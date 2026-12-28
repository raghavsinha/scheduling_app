import { CfnOutput, Duration, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Effect, OidcProviderNative, PolicyStatement, Role, WebIdentityPrincipal } from 'aws-cdk-lib/aws-iam';
import { SchedulingStack } from './scheduling-stack';
import { OPTIONAL_PARAMETERS, PARAMETERS } from './secrets';

/** A GitHub repository, with the numeric IDs its OIDC tokens carry. */
export interface GitHubRepository {
  owner: string;
  ownerId: number;
  name: string;
  id: number;
}

export interface CiStackProps extends StackProps {
  /** The repository allowed to deploy (gh api repos/OWNER/REPO gives the IDs). */
  repository: GitHubRepository;
  /** GitHub environment whose jobs may assume the role. */
  environment: string;
  app: SchedulingStack;
}

/**
 * Lets GitHub Actions deploy without stored AWS keys. GitHub's OIDC token is exchanged for a
 * one-hour session on a role that only jobs in this repo's `production` environment can assume
 * (the environment itself only allows the main branch). Deployed once from a developer machine:
 *   npx cdk deploy SchedulingAppCi
 *
 * The role has no direct admin rights, but it can use CDK's bootstrap roles, and CloudFormation
 * deploys with admin rights. So anyone who can run a production job can change the account;
 * the protection is the trust policy above plus who can push to main.
 */
/** e.g. repo:octo-org@123/octo-repo@456 (see the repo's actions/oidc/customization/sub setting). */
export const immutableSubjectPrefix = (r: GitHubRepository) => `repo:${r.owner}@${r.ownerId}/${r.name}@${r.id}`;

export class CiStack extends Stack {
  constructor(scope: Construct, id: string, props: CiStackProps) {
    super(scope, id, props);

    // One per account per issuer. If another project already made one, import it instead.
    const github = new OidcProviderNative(this, 'GitHubOidc', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    });

    const role = new Role(this, 'DeployRole', {
      roleName: 'scheduling-app-github-deploy',
      description: `GitHub Actions deploys for ${props.repository.owner}/${props.repository.name} (${props.environment} environment only)`,
      maxSessionDuration: Duration.hours(1),
      assumedBy: new WebIdentityPrincipal(github.oidcProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          // GitHub's immutable subject format: owner and repo IDs mean a deleted-and-recreated repo
          // with the same name can't assume this role.
          'token.actions.githubusercontent.com:sub': `${immutableSubjectPrefix(props.repository)}:environment:${props.environment}`,
        },
      }),
    });

    const { app } = props;
    const ssmVia = { StringEquals: { 'kms:ViaService': `ssm.${this.region}.amazonaws.com` } };
    const statements = [
      // cdk deploy: hand the work to the bootstrap roles (deploy, file publishing, lookup).
      new PolicyStatement({ actions: ['sts:AssumeRole'], resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-*`] }),
      // Read (never write) the deploy secrets: Neon URLs and the alert email. Only an admin can change them.
      new PolicyStatement({
        actions: ['ssm:GetParameters'],
        resources: [...Object.values(PARAMETERS), ...Object.values(OPTIONAL_PARAMETERS)].map(name => this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: name.slice(1) })),
      }),
      new PolicyStatement({ effect: Effect.ALLOW, actions: ['kms:Decrypt'], resources: ['*'], conditions: ssmVia }),
      // Find the stack outputs (backup function name for the pre-deploy backup).
      new PolicyStatement({ actions: ['cloudformation:DescribeStacks'], resources: [app.stackId] }),
      // Pre-deploy backup and the smoke test's backup check.
      new PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [app.backupFunction.functionArn] }),
      new PolicyStatement({ actions: ['s3:GetObject'], resources: [app.backupBucket.arnForObjects('daily/*')] }),
      // Smoke test: a throwaway user in this pool only.
      new PolicyStatement({
        actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminInitiateAuth',
          'cognito-idp:AdminUpdateUserAttributes', 'cognito-idp:AdminDeleteUser'],
        resources: [app.userPool.userPoolArn],
      }),
    ];
    statements.forEach(s => role.addToPolicy(s));

    new CfnOutput(this, 'DeployRoleArn', { value: role.roleArn, description: 'Set as the AWS_DEPLOY_ROLE_ARN variable of the GitHub production environment.' });
  }
}
