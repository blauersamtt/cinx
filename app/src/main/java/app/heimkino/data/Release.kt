package app.heimkino.data

import java.text.Normalizer

/** A release name taken apart: "Dune.2021.German.DL.2160p.BluRay.x265-GRP" -> Dune, 2021, [2160p, BluRay, x265, German, DL]. */
data class Release(val title: String, val year: Int, val season: Int?, val episode: Int?, val tags: List<String>) {
    companion object {
        private val FILE_END = Regex("\\.(nzb|mkv|mp4)$", RegexOption.IGNORE_CASE)
        private val CUT = Regex("\\b(19\\d{2}|20\\d{2})\\b|\\bS\\d{1,2}(E\\d{1,3})?\\b|\\b(German|English|DL|AC3|DTS|720p|1080p|2160p|WEB|BluRay|COMPLETE)\\b", RegexOption.IGNORE_CASE)
        private val YEAR = Regex("\\b(19\\d{2}|20\\d{2})\\b")
        private val EPISODE = Regex("\\bS(\\d{1,2})(?:E(\\d{1,3}))?\\b", RegexOption.IGNORE_CASE)
        private val TAGS = listOf("2160p", "1080p", "720p", "BluRay", "Remux", "WEB", "HDR", "DV", "x265", "HEVC", "x264", "German", "DL")
            .map { it to Regex("\\b$it\\b", RegexOption.IGNORE_CASE) }

        fun parse(name: String): Release {
            val clean = name.replace(FILE_END, "").replace(Regex("[._]"), " ").replace(Regex("\\s+"), " ").trim()
            // A title may start with a number that looks like a year ("1917"): only cut after the first word.
            val cut = CUT.findAll(clean).firstOrNull { it.range.first > 0 }?.range?.first
            val title = (if (cut != null) clean.take(cut) else clean).trim(' ', '-').ifBlank { clean }
            val se = EPISODE.find(clean)
            return Release(
                title = title,
                year = YEAR.findAll(clean).firstOrNull { it.range.first > 0 }?.value?.toInt() ?: 0,
                season = se?.groupValues?.get(1)?.toIntOrNull(),
                episode = se?.groupValues?.get(2)?.toIntOrNull(),
                tags = TAGS.filter { (_, re) -> re.containsMatchIn(clean) }.map { it.first }.take(5),
            )
        }
    }
}

/** For comparing titles: "Die Höhle der Löwen!" -> "diehohlederlowen". */
fun titleKey(title: String): String =
    Normalizer.normalize(title.replace("ß", "ss"), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase().replace(Regex("[^a-z0-9]+"), "")
