package bd.info.undal.app.net

/**
 * No session yet.
 *
 * Declared in `src/main` because **both** flavours need the same object: the rider build
 * and the vendor build each have a stub session until Firebase Auth lands with
 * onboarding. Two copies would be two definitions of "not signed in", and the day one of
 * them gained a real refresh the other would still be throwing.
 *
 * It is not a fake token. It throws an `IOException`, which [ApiClient] classifies as
 * [ApiError.Offline] — the screen shows "sign in" rather than pretending the network is
 * down, and nothing downstream can mistake it for a working credential, which is exactly
 * what the zero-mock rule forbids.
 */
object UnauthenticatedTokens : TokenProvider {
    override suspend fun idToken(forceRefresh: Boolean): String =
        throw java.io.IOException("sign in required")
}
