package bd.info.bsdc.app.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownEditorAstTableTest {
    @Test
    fun `table cells retain source ranges alignments and CRLF offsets`() {
        val source = "| **A** | B |\r\n| :---: | ---: |\r\n| one | two |"
        val ast = MarkdownEditorAstParser.parse(source)
        val block = ast.blocks.single { it.kind == MarkdownBlockKind.TABLE }
        val table = astTableData(ast, block)!!

        assertEquals(listOf(TableAlignment.CENTER, TableAlignment.RIGHT), table.alignments)
        assertEquals(listOf("**A**", "B"), table.headers.map { it.text })
        assertEquals(1, table.rows.size)
        assertEquals(listOf("one", "two"), table.rows.single().map { it.text })
        val cells = table.headers + table.rows.flatten()
        cells.forEach { cell ->
            assertEquals(cell.text, source.substring(cell.start, cell.end))
        }
        assertEquals(source.indexOf("**A**"), table.headers.first().start)
        val bodyStart = source.indexOf("| one")
        assertTrue(table.rows.single().all { it.start >= bodyStart })
    }

    @Test
    fun `escaped pipes do not create extra cells`() {
        val source = "| A\\|B | C |\n| --- | --- |\n| x | y |"
        val ast = MarkdownEditorAstParser.parse(source)
        val table = astTableData(ast, ast.blocks.single())!!

        assertEquals(2, table.headers.size)
        assertEquals("A\\|B", table.headers.first().text)
        assertEquals("C", table.headers.last().text)
        assertEquals(
            "A|B",
            astTableCellSpans(ast, ast.blocks.single().children, table.headers.first())
                .joinToString("") { it.text },
        )
        assertEquals(listOf("x", "y"), table.rows.single().map { it.text })
    }

    @Test
    fun `single column tables remain tables`() {
        val source = "| A |\n| --- |\n| one |"
        val ast = MarkdownEditorAstParser.parse(source)
        val block = ast.blocks.single()
        assertEquals(MarkdownBlockKind.TABLE, block.kind)
        val table = astTableData(ast, block)!!
        assertEquals(listOf("A"), table.headers.map { it.text })
        assertEquals(listOf(listOf("one")), table.rows.map { row -> row.map { it.text } })
    }

    @Test
    fun `short rows are padded without inventing source text`() {
        val source = "| A | B |\n| --- | --- |\n| only |"
        val ast = MarkdownEditorAstParser.parse(source)
        val table = astTableData(ast, ast.blocks.single())!!

        assertEquals(2, table.rows.single().size)
        assertEquals("only", table.rows.single().first().text)
        assertEquals("", table.rows.single().last().text)
        assertEquals(table.rows.single().last().start, table.rows.single().last().end)
    }
}
