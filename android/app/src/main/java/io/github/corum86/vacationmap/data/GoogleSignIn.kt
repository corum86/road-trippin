package io.github.corum86.vacationmap.data

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential

/** Asks the device who the user is at Google. */
fun interface GoogleSignIn {
    /**
     * A Google ID token for the account the user picks, made out to
     * `serverClientId` (the backend's OAuth client, which checks it); null if
     * they backed out. Throws when the device can't do it. `activityContext`
     * is the activity the account picker opens over.
     */
    suspend fun idToken(activityContext: Context, serverClientId: String): String?
}

/** Google sign-in through the system's Credential Manager (Google Play services underneath). */
class CredentialManagerGoogleSignIn : GoogleSignIn {
    override suspend fun idToken(activityContext: Context, serverClientId: String): String? {
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(GetSignInWithGoogleOption.Builder(serverClientId).build())
            .build()
        val credential = try {
            CredentialManager.create(activityContext).getCredential(activityContext, request).credential
        } catch (_: GetCredentialCancellationException) {
            return null
        }
        if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            return GoogleIdTokenCredential.createFrom(credential.data).idToken
        }
        throw IllegalStateException("Not a Google ID token: ${credential.type}")
    }
}
