# kotlinx.serialization keeps its generated serializers through its own
# consumer rules.

# Google sign-in: Credential Manager finds its Google Play services backend by name.
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** {
  *;
}
