import * as path from 'node:path';
import { existsSync } from 'node:fs';
import { Annotations, CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { CfnStage, CorsHttpMethod, HttpApi, HttpMethod, HttpNoneAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { Alarm, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { AccountRecovery, ClientAttributes, FeaturePlan, UserPool } from 'aws-cdk-lib/aws-cognito';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Effect, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { EmailIdentity, Identity } from 'aws-cdk-lib/aws-ses';
import { AllowedMethods, CachePolicy, Distribution, PriceClass, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { BucketDeployment, CacheControl, Source } from 'aws-cdk-lib/aws-s3-deployment';

import { PARAMETERS } from './secrets';

/** SecureString holding Neon's pooled URL, pushed by `npm run secrets:push` (CloudFormation can't create SecureStrings). */
export const DATABASE_URL_PARAMETER = PARAMETERS.pooledUrl;

export interface SchedulingStackProps extends StackProps {
  /** Where backup-failure alarms are emailed. Optional; the subscription must be confirmed from the email. */
  alertEmail?: string;
  /** Days a daily backup is kept before S3 deletes it. */
  backupRetentionDays?: number;
  /** Browser origins allowed to call the API (CORS). Defaults to the local Vite dev server. */
  allowedOrigins?: string[];
  /**
   * Sender of alert emails ("Name <address>" or an address); defaults to alertEmail. When set, its
   * domain must already be verified in SES (with DKIM records in its DNS); CDK doesn't create it.
   * When it defaults to alertEmail, CDK creates that address's identity and SES emails a
   * confirmation link. While the account is in the SES sandbox, mail only reaches verified addresses.
   */
  emailFrom?: string;
  /**
   * The site's own address, e.g. app.example.com, with an ISSUED ACM certificate for it in
   * us-east-1. Point the name's DNS (a CNAME) at the distribution's domain (the WebUrl output).
   * The CloudFront address keeps working too.
   */
  webDomain?: { name: string; certificateArn: string };
  /**
   * Turns the email sidecar off (no queue, sender, SES identity or alarm). In-app notifications are
   * unaffected; their emails are simply never sent. Defaults to on when a sender address exists.
   */
  emailAlerts?: boolean;
}

const root = path.join(__dirname, '..');

/**
 * Everything the app runs on, kept within free tiers:
 * Cognito (sign-in) → API Gateway HTTP API with a JWT authorizer → one Lambda for all routes → Neon.
 * Plus a daily backup Lambda writing to a private S3 bucket, with an alarm if it fails.
 */
export class SchedulingStack extends Stack {
  /** Exposed so the CI stack can grant its deploy role narrowly scoped access. */
  readonly userPool: UserPool;
  readonly backupBucket: Bucket;
  readonly backupFunction: NodejsFunction;

  constructor(scope: Construct, id: string, props: SchedulingStackProps = {}) {
    super(scope, id, props);

    // ---- Sign-in -------------------------------------------------------------------------------
    const userPool = this.userPool = new UserPool(this, 'Users', {
      userPoolName: 'scheduling-app-users',
      featurePlan: FeaturePlan.LITE,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      // An email change stays pending (old email still active) until the new one is verified,
      // so the API never sees an unverified email on an existing user.
      keepOriginal: { email: true },
      standardAttributes: { email: { required: true, mutable: true }, fullname: { required: true, mutable: true } },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      passwordPolicy: { minLength: 10, requireLowercase: true, requireUppercase: false, requireDigits: true, requireSymbols: false },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const webClient = userPool.addClient('WebClient', {
      userPoolClientName: 'scheduling-app-web',
      generateSecret: false, // a browser app can't keep a secret
      // userSrp: the frontend's sign-in. adminUserPassword: only callable with IAM credentials, used by smoke tests.
      authFlows: { userSrp: true, adminUserPassword: true },
      preventUserExistenceErrors: true,
      readAttributes: new ClientAttributes().withStandardAttributes({ email: true, emailVerified: true, fullname: true, phoneNumber: true }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true, fullname: true, phoneNumber: true }),
    });

    // ---- Shared Lambda settings ----------------------------------------------------------------
    const readDatabaseUrl = [
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: DATABASE_URL_PARAMETER.slice(1) })],
      }),
      // Decrypt the SecureString with the AWS-managed SSM key, and only through SSM.
      new PolicyStatement({
        effect: Effect.ALLOW, actions: ['kms:Decrypt'], resources: ['*'],
        conditions: { StringEquals: { 'kms:ViaService': `ssm.${this.region}.amazonaws.com` } },
      }),
    ];
    const lambdaDefaults = (name: string): Partial<NodejsFunctionProps> => ({
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      projectRoot: root,
      depsLockFilePath: path.join(root, 'package-lock.json'),
      handler: 'handler',
      bundling: {
        target: 'node24',
        minify: true,
        sourceMap: true,
        // Bundle the AWS SDK too, so the deployed code is exactly what was tested locally.
        externalModules: ['pg-native'],
      },
      logGroup: new LogGroup(this, `${name}Logs`, { retention: RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }),
    });

    // ---- API -----------------------------------------------------------------------------------
    // No reserved concurrency: the account-wide limit (10 on new accounts) already caps instances,
    // and AWS refuses reservations that would leave fewer than 10 unreserved.
    const apiFunction = new NodejsFunction(this, 'ApiFunction', {
      ...lambdaDefaults('Api'),
      description: 'Scheduling app HTTP API (all routes)',
      entry: path.join(root, 'src/api/lambda.ts'),
      memorySize: 512,
      timeout: Duration.seconds(10),
      environment: {
        DATABASE_URL_PARAMETER,
        DATABASE_POOL_MAX: '2',
        NODE_OPTIONS: '--enable-source-maps',
      },
    });
    readDatabaseUrl.forEach(s => apiFunction.addToRolePolicy(s));

    const authorizer = new HttpJwtAuthorizer('CognitoAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, { jwtAudience: [webClient.userPoolClientId] });
    // The gateway answers CORS preflights itself (before the authorizer) and adds the headers to responses.
    // ---- Web app hosting: a private bucket behind CloudFront (HTTPS) -------------------------------
    // Built from web/ (npm run build --prefix web) before synth; the API and Cognito IDs are written
    // to config.json at deploy time, so the same build works anywhere.
    const webBucket = new Bucket(this, 'Web', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL, encryption: BucketEncryption.S3_MANAGED, enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY, autoDeleteObjects: true, // only build output; redeploying restores it
    });
    const web = new Distribution(this, 'WebDistribution', {
      comment: 'Scheduling app web frontend',
      defaultRootObject: 'index.html',
      ...(props.webDomain ? { domainNames: [props.webDomain.name], certificate: Certificate.fromCertificateArn(this, 'WebCertificate', props.webDomain.certificateArn) } : {}),
      priceClass: PriceClass.PRICE_CLASS_100, // North America and Europe edges: cheapest
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED, // honours each file's Cache-Control (set below)
      },
      // The app routes in the browser: any path that isn't a file serves index.html.
      errorResponses: [403, 404].map((httpStatus) => ({ httpStatus, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: Duration.seconds(0) })),
    });
    const webUrl = `https://${web.distributionDomainName}`;
    // The address people use: the site's own domain when there is one.
    const siteUrl = props.webDomain ? `https://${props.webDomain.name}` : webUrl;
    apiFunction.addEnvironment('APP_URL', siteUrl); // links in alert emails

    const api = new HttpApi(this, 'Api', { apiName: 'scheduling-app', defaultAuthorizer: authorizer, corsPreflight: {
      allowOrigins: [...(props.allowedOrigins ?? ['http://localhost:5173']), webUrl, ...(siteUrl !== webUrl ? [siteUrl] : [])],
      allowHeaders: ['authorization', 'content-type'],
      allowMethods: [CorsHttpMethod.ANY],
      maxAge: Duration.days(1),
    } });
    const integration = new HttpLambdaIntegration('ApiIntegration', apiFunction);
    api.addRoutes({ path: '/health', methods: [HttpMethod.GET], integration, authorizer: new HttpNoneAuthorizer() });
    // Every method but OPTIONS: an ANY route would send CORS preflights (which carry no token) to the JWT
    // authorizer and fail them with 401. With no OPTIONS route, API Gateway answers preflights itself.
    api.addRoutes({ path: '/{proxy+}', methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.PUT, HttpMethod.PATCH, HttpMethod.DELETE], integration });
    // Cost guard: a runaway client gets 429s from the gateway instead of running Lambdas.
    const stage = api.defaultStage!.node.defaultChild as CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 10, throttlingBurstLimit: 20 };

    // ---- Backups -------------------------------------------------------------------------------
    const backupBucket = this.backupBucket = new Bucket(this, 'Backups', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(props.backupRetentionDays ?? 35) }],
      removalPolicy: RemovalPolicy.RETAIN, // never lose backups with the stack
    });
    const backupFunction = this.backupFunction = new NodejsFunction(this, 'BackupFunction', {
      ...lambdaDefaults('Backup'),
      description: 'Daily database backup to S3',
      entry: path.join(root, 'src/backup/lambda.ts'),
      memorySize: 512,
      timeout: Duration.minutes(2),
      retryAttempts: 0, // the schedule retries instead
      environment: {
        DATABASE_URL_PARAMETER,
        DATABASE_POOL_MAX: '1',
        BACKUP_BUCKET: backupBucket.bucketName,
        NODE_OPTIONS: '--enable-source-maps',
      },
    });
    readDatabaseUrl.forEach(s => backupFunction.addToRolePolicy(s));
    backupBucket.grantPut(backupFunction, 'daily/*'); // write-only, and only under daily/

    // 08:00 UTC = 3-4 a.m. US Eastern, when nobody is scheduling.
    new Rule(this, 'DailyBackup', {
      description: 'Run the database backup once a day',
      schedule: Schedule.cron({ minute: '0', hour: '8' }),
      targets: [new LambdaFunction(backupFunction, { retryAttempts: 2 })],
    });

    const alerts = new Topic(this, 'Alerts', { displayName: 'Scheduling app alerts' });
    if (props.alertEmail) alerts.addSubscription(new EmailSubscription(props.alertEmail));
    new Alarm(this, 'BackupFailed', {
      alarmDescription: 'The daily database backup failed.',
      metric: backupFunction.metricErrors({ period: Duration.hours(1), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new SnsAction(alerts));

    // ---- Alert emails (the sidecar to notifications) ---------------------------------------------
    // The API queues one message per new notification; the sender Lambda delivers each through SES.
    // Failed sends retry 3 times, then park in the dead-letter queue and raise an alarm.
    const emailFrom = props.emailFrom ?? props.alertEmail;
    if (emailFrom && props.emailAlerts !== false) {
      const deadLetters = new Queue(this, 'AlertEmailsFailed', { retentionPeriod: Duration.days(14), encryption: QueueEncryption.SQS_MANAGED });
      const alertQueue = new Queue(this, 'AlertEmails', {
        visibilityTimeout: Duration.seconds(60), // 6x the sender's timeout, as AWS recommends
        encryption: QueueEncryption.SQS_MANAGED,
        deadLetterQueue: { queue: deadLetters, maxReceiveCount: 3 },
      });
      alertQueue.grantSendMessages(apiFunction);
      apiFunction.addEnvironment('ALERT_QUEUE_URL', alertQueue.queueUrl);

      // CDK creates only the alert address's identity, and keeps it when a domain sender (emailFrom, verified in SES
      // with DNS records outside this stack) takes over, so switching senders deletes nothing.
      if (props.alertEmail) new EmailIdentity(this, 'AlertSender', { identity: Identity.email(props.alertEmail) });
      const senderFunction = new NodejsFunction(this, 'AlertSenderFunction', {
        ...lambdaDefaults('AlertSender'),
        description: 'Sends alert emails from the queue through SES',
        entry: path.join(root, 'src/notifications/sender.lambda.ts'),
        memorySize: 256,
        timeout: Duration.seconds(10),
        environment: { EMAIL_FROM: emailFrom, NODE_OPTIONS: '--enable-source-maps' },
      });
      senderFunction.addToRolePolicy(new PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [this.formatArn({ service: 'ses', resource: 'identity', resourceName: '*' })],
      }));
      // At most 2 senders at once: a burst of emails waits in the queue instead of using up Lambda concurrency.
      senderFunction.addEventSource(new SqsEventSource(alertQueue, { batchSize: 10, reportBatchItemFailures: true, maxConcurrency: 2 }));
      new Alarm(this, 'AlertEmailsFailedAlarm', {
        alarmDescription: 'Alert emails failed to send and are in the dead-letter queue.',
        metric: deadLetters.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(alerts));
    }

    // ---- Web app files ------------------------------------------------------------------------
    const dist = path.join(root, 'web/dist');
    if (existsSync(path.join(dist, 'index.html'))) {
      // Hashed assets never change, so they cache for a year; prune off so old tabs keep loading theirs.
      new BucketDeployment(this, 'WebAssets', {
        destinationBucket: webBucket, sources: [Source.asset(dist, { exclude: ['index.html'] })], prune: false,
        cacheControl: [CacheControl.fromString('public, max-age=31536000, immutable')],
      });
      // index.html and config.json are never cached, so a deploy shows up on the next page load.
      new BucketDeployment(this, 'WebEntry', {
        destinationBucket: webBucket, prune: false, distribution: web, distributionPaths: ['/index.html', '/config.json'],
        sources: [
          Source.asset(dist, { exclude: ['**', '!index.html'] }),
          Source.jsonData('config.json', { apiUrl: api.apiEndpoint, auth: { kind: 'cognito', userPoolId: userPool.userPoolId, userPoolClientId: webClient.userPoolClientId } }),
        ],
        cacheControl: [CacheControl.noCache()],
      });
    } else {
      Annotations.of(this).addWarning('web/dist is missing: run "npm run build --prefix web" first. The web app files were not deployed.');
    }

    // ---- Outputs (the frontend needs the first three) -------------------------------------------
    new CfnOutput(this, 'WebUrl', { value: webUrl });
    new CfnOutput(this, 'SiteUrl', { value: siteUrl });
    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: webClient.userPoolClientId });
    new CfnOutput(this, 'BackupBucketName', { value: backupBucket.bucketName });
    new CfnOutput(this, 'BackupFunctionName', { value: backupFunction.functionName });
    new CfnOutput(this, 'ApiFunctionName', { value: apiFunction.functionName });
  }
}
