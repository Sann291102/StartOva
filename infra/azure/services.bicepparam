using './services.bicep'

// Copy to services.staging.local.bicepparam before supplying actual resource
// IDs and Key Vault secret URLs. Do not add secret values to this file.
param location = 'centralindia'
param namePrefix = 'startova-staging'
param managedEnvironmentId = '/subscriptions/<subscription-id>/resourceGroups/startova-staging-rg/providers/Microsoft.App/managedEnvironments/startova-staging-env'
param containerAppsIdentityResourceId = '/subscriptions/<subscription-id>/resourceGroups/startova-staging-rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/startova-staging-containers'
param containerRegistryLoginServer = 'startovastagingacr.azurecr.io'
param imageTag = '<git-commit-sha>'
param publicOrigin = 'https://staging.example.com'
param trustedProxyHops = 0
param secretUrls = {
  databaseUrl: 'https://startova-staging-kv.vault.azure.net/secrets/database-url/<version>'
  jwtSecret: 'https://startova-staging-kv.vault.azure.net/secrets/jwt-secret/<version>'
  adminApiToken: 'https://startova-staging-kv.vault.azure.net/secrets/admin-api-token/<version>'
  sentinelServiceToken: 'https://startova-staging-kv.vault.azure.net/secrets/sentinel-service-token/<version>'
  serviceToken: 'https://startova-staging-kv.vault.azure.net/secrets/service-token/<version>'
  dhanAccessToken: 'https://startova-staging-kv.vault.azure.net/secrets/dhan-access-token/<version>'
}
