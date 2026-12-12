package bd.info.bsdc.app.core.designsystem

import kotlin.math.ceil
import kotlin.math.roundToInt

/**
 * Pure, deterministic Smart Suggestions engine (100% parity with Web
 * `main-site/src/lib/suggestions/smart-suggestions.ts`).
 */
data class BsdcSkillMatchResult(
    val scorePct: Int,
    val matched: List<String>,
    val missing: List<String>,
)

data class BsdcProfileStep(
    val id: String,
    val done: Boolean,
    val labelEn: String,
    val labelBn: String,
    val weight: Int,
)

data class BsdcProfileCompletenessResult(
    val scorePct: Int,
    val steps: List<BsdcProfileStep>,
    val nextStep: BsdcProfileStep?,
)

enum class BsdcDetectedScript { BN, EN, MIXED }

data class BsdcComposerAssistantHint(
    val detectedLanguage: BsdcDetectedScript,
    val suggestedTags: List<String>,
    val missingAltTextCount: Int,
    val readTimeMinutes: Int,
)

object BsdcSuggestionsEngine {
    private val cleanRegex = Regex("[^a-z0-9\\u0980-\\u09ff+#.-]")
    private val bnRegex = Regex("[\\u0980-\\u09ff]")
    private val enRegex = Regex("[a-zA-Z]")
    private val hashtagRegex = Regex("#([a-zA-Z0-9\\u0980-\\u09ff_-]{2,32})")

    private val keywordTags: List<Pair<Regex, String>> = listOf(
        Regex("\\b(react|nextjs|vite|typescript|frontend)\\b", RegexOption.IGNORE_CASE) to "webdev",
        Regex("\\b(kotlin|android|compose|jetpack)\\b", RegexOption.IGNORE_CASE) to "android",
        Regex("\\b(supabase|postgres|sql|database)\\b", RegexOption.IGNORE_CASE) to "database",
        Regex("\\b(ai|ml|llm|python|pytorch)\\b", RegexOption.IGNORE_CASE) to "ai",
        Regex("\\b(job|hiring|vacancy|career)\\b|চাকরি|নিয়োগ", RegexOption.IGNORE_CASE) to "jobs",
        Regex("\\b(freelance|gig|client|portfolio)\\b|ফ্রিল্যান্স", RegexOption.IGNORE_CASE) to "gigs",
        Regex("\\b(security|owasp|privacy|rls)\\b|নিরাপত্তা", RegexOption.IGNORE_CASE) to "security",
        Regex("\\b(sylhet|dhaka|chattogram|bangladesh)\\b|সিলেট|ঢাকা|বাংলাদেশ", RegexOption.IGNORE_CASE) to "bangladesh",
    )

    private fun normalize(raw: String): String =
        raw.trim().lowercase().replace(cleanRegex, "")

    fun computeSkillOverlap(
        memberSkills: List<String>,
        requiredSkills: List<String>,
    ): BsdcSkillMatchResult {
        val requiredMap = linkedMapOf<String, String>()
        for (skill in requiredSkills) {
            val key = normalize(skill)
            if (key.isNotEmpty() && key !in requiredMap) {
                requiredMap[key] = skill.trim()
            }
        }
        if (requiredMap.isEmpty()) return BsdcSkillMatchResult(0, emptyList(), emptyList())

        val memberSet = memberSkills.map(::normalize).filter { it.isNotEmpty() }.toSet()
        val matched = mutableListOf<String>()
        val missing = mutableListOf<String>()
        for ((key, display) in requiredMap) {
            if (key in memberSet) matched += display else missing += display
        }
        val pct = ((matched.size.toDouble() / requiredMap.size.toDouble()) * 100.0).roundToInt()
        return BsdcSkillMatchResult(scorePct = pct, matched = matched, missing = missing)
    }

    fun computeProfileCompleteness(
        displayName: String?,
        bio: String?,
        avatarUrl: String?,
        skills: List<String>,
        location: String?,
        emailVerified: Boolean,
    ): BsdcProfileCompletenessResult {
        val steps = listOf(
            BsdcProfileStep("name", !displayName.isNullOrBlank() && displayName.trim().length >= 2, "Add display name", "নাম যুক্ত করুন", 15),
            BsdcProfileStep("avatar", !avatarUrl.isNullOrBlank(), "Upload profile photo", "প্রোফাইল ছবি দিন", 20),
            BsdcProfileStep("bio", !bio.isNullOrBlank() && bio.trim().length >= 16, "Write a short bio", "সংক্ষিপ্ত পরিচিতি লিখুন", 20),
            BsdcProfileStep("skills", skills.count { it.isNotBlank() } >= 2, "Add at least 2 skills", "অন্তত ২টি দক্ষতা যোগ করুন", 20),
            BsdcProfileStep("location", !location.isNullOrBlank() && location.trim().length >= 2, "Set city or district", "শহর বা জেলা যুক্ত করুন", 10),
            BsdcProfileStep("email", emailVerified, "Verify email address", "ইমেইল যাচাই করুন", 15),
        )
        val earned = steps.sumOf { if (it.done) it.weight else 0 }
        val total = steps.sumOf { it.weight }
        val pct = if (total > 0) ((earned.toDouble() / total.toDouble()) * 100.0).roundToInt() else 0
        return BsdcProfileCompletenessResult(
            scorePct = pct,
            steps = steps,
            nextStep = steps.firstOrNull { !it.done },
        )
    }

    fun analyzeComposerDraft(
        text: String,
        existingTags: List<String> = emptyList(),
        attachmentAltTexts: List<String?> = emptyList(),
    ): BsdcComposerAssistantHint {
        val bnCount = bnRegex.findAll(text).count()
        val enCount = enRegex.findAll(text).count()
        val lang = when {
            bnCount > 0 && enCount > 0 -> {
                val ratio = bnCount.toDouble() / (bnCount + enCount).toDouble()
                when {
                    ratio >= 0.75 -> BsdcDetectedScript.BN
                    ratio <= 0.25 -> BsdcDetectedScript.EN
                    else -> BsdcDetectedScript.MIXED
                }
            }
            bnCount > 0 -> BsdcDetectedScript.BN
            else -> BsdcDetectedScript.EN
        }

        val existing = existingTags.map(::normalize).toSet()
        val suggested = mutableListOf<String>()
        for (match in hashtagRegex.findAll(text)) {
            val tag = match.groupValues[1].lowercase()
            if (normalize(tag) !in existing && tag !in suggested) suggested += tag
        }
        for ((pattern, tag) in keywordTags) {
            if (pattern.containsMatchIn(text) && tag !in existing && tag !in suggested) {
                suggested += tag
            }
            if (suggested.size >= 5) break
        }

        val missingAlt = attachmentAltTexts.count { it.isNullOrBlank() || it.trim().length < 2 }
        val trimmed = text.trim()
        val words = if (trimmed.isEmpty()) 0 else trimmed.split(Regex("\\s+")).size
        val readMin = if (words == 0) 0 else maxOf(1, ceil(words.toDouble() / 180.0).toInt())

        return BsdcComposerAssistantHint(
            detectedLanguage = lang,
            suggestedTags = suggested.take(5),
            missingAltTextCount = missingAlt,
            readTimeMinutes = readMin,
        )
    }
}
