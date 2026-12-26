import * as path from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { CfnStage, HttpApi, HttpMethod, HttpNoneAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2';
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

import { PARAMETERS } from './secrets';

/** SecureString holding Neon's pooled URL, pushed by `npm run secrets:push` (CloudFormation can't create SecureStrings). */
export const DATABASE_URL_PARAMETER = PARAMETERS.pooledUrl;

export interface SchedulingStackProps extends StackProps {
  /** Where backup-failure alarms are emailed. Optional; the subscription must be confirmed from the email. */
  alertEmail?: string;
  /** Days a daily backup is kept before S3 deletes it. */
  backupRetentionDays?: number;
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
      readAttributes: new ClientAttributes().withStandardAttributes({ email: true, emailVerified: true, fullname: true }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true, fullname: true }),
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
    const api = new HttpApi(this, 'Api', { apiName: 'scheduling-app', defaultAuthorizer: authorizer });
    const integration = new HttpLambdaIntegration('ApiIntegration', apiFunction);
    api.addRoutes({ path: '/health', methods: [HttpMethod.GET], integration, authorizer: new HttpNoneAuthorizer() });
    api.addRoutes({ path: '/{proxy+}', methods: [HttpMethod.ANY], integration });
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

    // ---- Outputs (the frontend needs the first three) -------------------------------------------
    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: webClient.userPoolClientId });
    new CfnOutput(this, 'BackupBucketName', { value: backupBucket.bucketName });
    new CfnOutput(this, 'BackupFunctionName', { value: backupFunction.functionName });
    new CfnOutput(this, 'ApiFunctionName', { value: apiFunction.functionName });
  }
}
