package bd.info.bsdc.app.feature.discover

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ProfileTargetTest {
    @Test
    fun `maximum length usernames remain username lookups`() {
        val handle = "a".repeat(24)
        assertFalse(profileTargetUsesUid(handle))
        assertFalse(profileTargetUsesUid("@$handle"))
    }

    @Test
    fun `uid fallback paths resolve by uid with or without at prefix`() {
        val uid = "550e8400-e29b-41d4-a716-446655440000"
        assertTrue(profileTargetUsesUid(uid))
        assertTrue(profileTargetUsesUid("@$uid"))
    }
}
