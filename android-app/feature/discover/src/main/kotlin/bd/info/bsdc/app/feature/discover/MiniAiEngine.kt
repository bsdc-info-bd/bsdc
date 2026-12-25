package bd.info.bsdc.app.feature.discover

/** A pure, deterministic, self-hosted answer rule; no model or network call. */
data class MiniAiAnswer(
    val text: MemberLocalizedText,
    val url: String? = null,
)

data class MiniAiQuickPrompt(
    val id: String,
    val label: MemberLocalizedText,
    val prompt: String,
)

val MINI_AI_QUICK_PROMPTS = listOf(
    MiniAiQuickPrompt(
        "streak",
        MemberLocalizedText("Keep my streak going", "আমার স্ট্রীক বজায় রাখুন"),
        "How can I keep my streak going?",
    ),
    MiniAiQuickPrompt(
        "learn",
        MemberLocalizedText("Continue learning", "শেখা চালিয়ে যান"),
        "Help me continue learning",
    ),
    MiniAiQuickPrompt(
        "community",
        MemberLocalizedText("Find a community", "কমিউনিটি খুঁজুন"),
        "Find a group or event for me",
    ),
    MiniAiQuickPrompt(
        "privacy",
        MemberLocalizedText("How does Mini AI work?", "Mini AI কীভাবে কাজ করে?"),
        "How does Mini AI work?",
    ),
)

private fun String.hasAny(vararg words: String): Boolean {
    val prompt = lowercase()
    return words.any { prompt.contains(it.lowercase()) }
}

private fun suggestion(insights: MemberInsights?, condition: String) =
    insights?.suggestions?.firstOrNull { it.condition == condition }

private fun destination(value: String?, fallback: String): String =
    safeMemberInternalPath(value, fallback)

/** The Android counterpart of the Web deterministic rule engine. */
fun answerMiniAi(input: String, insights: MemberInsights?): MiniAiAnswer {
    if (insights?.miniAiEnabled == false) {
        return MiniAiAnswer(
            MemberLocalizedText(
                "Mini AI is turned off for your account. You can turn it back on in your streak preferences.",
                "আপনার অ্যাকাউন্টে Mini AI বন্ধ আছে। আপনি আপনার স্ট্রীক পছন্দ থেকে আবার চালু করতে পারেন।",
            ),
        )
    }
    val prompt = input.trim()
    val current = insights?.currentStreak ?: 0
    val longest = insights?.longestStreak ?: 0
    val learning = suggestion(insights, "learning_idle")
    val community = suggestion(insights, "community_idle")
    val streak = suggestion(insights, "streak_at_risk")
    val explainsMiniAi = prompt.hasAny("mini ai") && prompt.hasAny("how", "work", "privacy", "কাজ", "কীভাবে", "গোপনীয়")

    if (explainsMiniAi || prompt.hasAny("privacy", "external", "api", "model", "গোপনীয়", "এআই")) {
        return MiniAiAnswer(
            MemberLocalizedText(
                "Mini AI runs deterministic rules on BSDC infrastructure. It does not send your messages to a third-party LLM or external AI API. Recommendations come from your own activity and the local rule catalogue.",
                "Mini AI বিএসডিসি অবকাঠামোতে নির্ধারিত নিয়ম দিয়ে চলে। আপনার বার্তা তৃতীয় পক্ষের LLM বা বাহ্যিক AI API-তে পাঠানো হয় না। সুপারিশ আপনার নিজস্ব কার্যকলাপ ও স্থানীয় নিয়ম থেকে আসে।",
            ),
        )
    }
    if (prompt.hasAny("streak", "daily", "today", "check in", "স্ট্রীক", "दैनिक", "আজ")) {
        val guidance = streak?.body
        return MiniAiAnswer(
            MemberLocalizedText(
                "You are on a $current-day streak (longest: $longest). ${if (insights?.activeToday == true) "You have already checked in today." else "One meaningful action today keeps it going."}${guidance?.let { " ${it.en}" }.orEmpty()}",
                "আপনার $current দিনের স্ট্রীক (সর্বোচ্চ: $longest)। ${if (insights?.activeToday == true) "আজ আপনি চেক ইন করেছেন।" else "আজ একটি অর্থপূর্ণ কাজ স্ট্রীক বজায় রাখবে।"}${guidance?.let { " ${it.bn}" }.orEmpty()}",
            ),
            "/streak",
        )
    }
    if (prompt.hasAny("learn", "lesson", "course", "study", "learning", "শেখা", "পাঠ", "কোর্স")) {
        return MiniAiAnswer(
            learning?.body ?: MemberLocalizedText(
                "Choose a BSDC Academy course and continue with your next lesson. A small learning session counts toward your daily activity.",
                "বিএসডিসি একাডেমির একটি কোর্স বেছে নিন এবং পরবর্তী পাঠ চালিয়ে যান। ছোট শেখা সেশন আপনার দৈনিক কার্যকলাপ হিসেবে গণনা হবে।",
            ),
            destination(learning?.url, "/learn"),
        )
    }
    if (prompt.hasAny("group", "event", "community", "conversation", "গ্রুপ", "ইভেন্ট", "কমিউনিটি")) {
        return MiniAiAnswer(
            community?.body ?: MemberLocalizedText(
                "Explore BSDC groups and events. Joining a conversation is a good way to share what you are building.",
                "বিএসডিসি গ্রুপ ও ইভেন্ট দেখুন। আপনি যা বানাচ্ছেন তা শেয়ার করতে আলোচনা ভালো জায়গা।",
            ),
            destination(community?.url, "/groups"),
        )
    }
    if (prompt.hasAny("job", "freelance", "opportunity", "work", "চাকরি", "ফ্রিল্যান্স")) {
        val freelance = prompt.hasAny("freelance", "ফ্রিল্যান্স")
        return MiniAiAnswer(
            if (freelance) MemberLocalizedText(
                "Browse freelance gigs and find a project that matches your skills. Every opportunity stays inside BSDC.",
                "আপনার দক্ষতার সঙ্গে মিলে এমন ফ্রিল্যান্স গিগ দেখুন। সব সুযোগ বিএসডিসির ভেতরেই থাকবে।",
            ) else MemberLocalizedText(
                "Browse the BSDC jobs board for local and remote opportunities. Your profile skills help you choose relevant roles.",
                "বিএসডিসি জব বোর্ডে স্থানীয় ও দূরবর্তী সুযোগ দেখুন। আপনার প্রোফাইলের দক্ষতা প্রাসঙ্গিক ভূমিকায় সাহায্য করবে।",
            ),
            if (freelance) "/freelance" else "/jobs",
        )
    }
    if (prompt.hasAny("profile", "bio", "skill", "প্রোফাইল", "দক্ষতা")) {
        return MiniAiAnswer(
            MemberLocalizedText(
                "Add your skills, location and a short bio. A useful profile helps other members discover your work and collaborate.",
                "আপনার দক্ষতা, অবস্থান ও সংক্ষিপ্ত বায়ো যোগ করুন। তথ্যবহুল প্রোফাইল অন্য সদস্যদের আপনার কাজ খুঁজে পেতে সাহায্য করবে।",
            ),
            "/settings/account",
        )
    }
    if (prompt.hasAny("playground", "code", "snippet", "কোড")) {
        return MiniAiAnswer(
            MemberLocalizedText(
                "Open the light split-pane Playground to try a snippet, compare code and share your work with the community.",
                "সাদা পটভূমির বিভক্ত প্যানের Playground খুলে কোড স্নিপেট চেষ্টা করুন, কোড তুলনা করুন ও কমিউনিটির সঙ্গে কাজ শেয়ার করুন।",
            ),
            "/playground",
        )
    }
    if (prompt.hasAny("hello", "help", "what can you", "হ্যালো", "সাহায্য", "কী করতে")) {
        return MiniAiAnswer(
            MemberLocalizedText(
                "I can help you keep your streak, continue a lesson, find a group or event, explore jobs, or improve your profile. Everything is deterministic and hosted by BSDC.",
                "আমি আপনার স্ট্রীক বজায় রাখা, পাঠ চালিয়ে যাওয়া, গ্রুপ বা ইভেন্ট খোঁজা, চাকরি দেখা বা প্রোফাইল উন্নত করার সাহায্য করতে পারি। সবকিছু নির্ধারিত ও বিএসডিসি দ্বারা হোস্টেড।",
            ),
        )
    }
    val fallback = insights?.suggestions?.firstOrNull()
    return MiniAiAnswer(
        fallback?.body ?: MemberLocalizedText(
            "Try a quick prompt about your streak, learning, community, jobs or profile. I will guide you with BSDC rules, not a third-party model.",
            "আপনার স্ট্রীক, শেখা, কমিউনিটি, চাকরি বা প্রোফাইল সম্পর্কে দ্রুত প্রশ্ন চেষ্টা করুন। তৃতীয় পক্ষের মডেল নয়, বিএসডিসির নিয়ম অনুযায়ী গাইড করব।",
        ),
        destination(fallback?.url, "/"),
    )
}
