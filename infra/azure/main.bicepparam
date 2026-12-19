using './main.bicep'

// Copy this to a non-committed *.bicepparam file and replace every value.
// Names must be globally unique where Azure requires it.
param location = 'centralindia'
param environment = 'staging'
param containerRegistryName = 'startovastagingacr'
param keyVaultName = 'startova-staging-kv'
param containerAppsEnvironmentName = 'startova-staging-env'
param serviceBusNamespaceName = 'startova-staging-bus'
