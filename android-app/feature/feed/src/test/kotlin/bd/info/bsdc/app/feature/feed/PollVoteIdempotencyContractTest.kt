package bd.info.bsdc.app.feature.feed

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PollVoteIdempotencyContractTest {
    @Test
    fun retryUsesAtomicUpsertAndVoteCountsOnlyMoveWhenTheChoiceChanges() {
        val sql = readRepoFile("supabase", "migrations", "0212_bsdc_poll_vote_upsert.sql")

        assertTrue(
            "a retry must upsert the member's existing ballot instead of deleting it first",
            sql.contains("on conflict (post_id, voter_uid) do update"),
        )
        assertTrue(
            "the count trigger must run for updates as well as inserts/deletes",
            sql.contains("after insert or update or delete on public.poll_votes"),
        )
        assertTrue(
            "reselecting the same option must not change either option's count",
            sql.contains("old.option_id is distinct from new.option_id"),
        )
        assertFalse(
            "the old delete-then-insert implementation has a concurrent retry gap",
            sql.contains("delete from public.poll_votes"),
        )
        assertTrue(sql.contains("'poll/option-mismatch'"))
        assertTrue(sql.contains("returns trigger\nlanguage plpgsql\nsecurity definer\nset search_path"))
    }

    private fun readRepoFile(vararg parts: String): String {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        repeat(6) {
            val candidate = dir?.let { root -> parts.fold(root) { acc, part -> acc.resolve(part) } }
            if (candidate != null && candidate.isFile) return candidate.readText()
            dir = dir?.parentFile
        }
        error("could not find ${parts.joinToString("/")} above ${System.getProperty("user.dir")}")
    }
}
