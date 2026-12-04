package bd.info.undal.app.vendor

import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.StatementDto
import bd.info.undal.app.vendor.data.Tone
import bd.info.undal.app.vendor.statement.StatementState
import bd.info.undal.app.vendor.statement.StatementViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * The statement tab.
 *
 * The one rule worth a test above all others: **a statement that does not reconcile is
 * never rendered.** Everything else here is copy, but a wrong payout figure is money.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StatementViewModelTest {

    private fun statement(
        net: Long = 80_500,
        orders: Int = 12,
        residual: Long = 0,
        gross: Long = 100_000,
        adjustments: Long = 0,
        discount: Long = 0,
        smallShare: Long = 500,
    ) = StatementDto(
        storeId = "store-1",
        grossPoisha = gross,
        commissionPoisha = 15_000,
        taxPoisha = 5_000,
        discountPoisha = discount,
        smallFeeSharePoisha = smallShare,
        adjustmentsPoisha = adjustments,
        netPoisha = net,
        orderCount = orders,
        residualPoisha = residual,
        periodStartDate = "2026-11-28",
        periodEndDate = "2026-12-04",
    )

    private fun vm(api: FakeVendorApi, scope: kotlinx.coroutines.test.TestScope) =
        StatementViewModel(api, scope, { "store-1" })

    @Test
    fun `a reconciling statement is shown with its period`() = runTest {
        val model = vm(FakeVendorApi(statementOf = { _, _ -> ApiResult.Ok(statement()) }), this)
        model.refresh()
        runCurrent()

        val state = model.state.value as StatementState.Loaded
        assertThat(state.statement.netPoisha).isEqualTo(80_500)
        assertThat(state.statement.periodStartDate).isEqualTo("2026-11-28")
        assertThat(state.statement.orderCount).isEqualTo(12)
    }

    @Test
    fun `a statement that does not reconcile is withheld, with the amount`() = runTest {
        val model = vm(
            FakeVendorApi(statementOf = { _, _ -> ApiResult.Ok(statement(residual = 1)) }),
            this,
        )
        model.refresh()
        runCurrent()

        val state = model.state.value as StatementState.Unusable
        // The unexplained poisha is named: a support agent can act on "1 poisha",
        // and a screen showing a net figure cannot be un-shown.
        assertThat(state.reason).contains("1 poisha unexplained")
        assertThat(state.reason).contains("do not pay against it")
    }

    @Test
    fun `a quiet week is a statement, not a failure`() = runTest {
        val model = vm(
            FakeVendorApi(statementOf = { _, _ -> ApiResult.Ok(statement(net = 0, orders = 0, gross = 0)) }),
            this,
        )
        model.refresh()
        runCurrent()

        // A new shop's first Monday must not read "did not load".
        assertThat(model.state.value).isEqualTo(StatementState.Absent)
    }

    @Test
    fun `offsets are drawn as deductions and credits, and zero lines are omitted`() {
        val lines = statement(adjustments = -1_100, smallShare = 0).lines
        // Sales, commission, tax, adjustment — no small-fee line at all.
        assertThat(lines.map { it.label }).containsExactly(
            "Your sales",
            "Platform commission (15%)",
            "VAT withheld (5%)",
            "Adjustments",
        ).inOrder()
        assertThat(lines.first { it.label == "Platform commission (15%)" }.tone).isEqualTo(Tone.DEDUCTION)
        assertThat(lines.first { it.label == "Adjustments" }.poisha).isEqualTo(-1_100)
    }

    @Test
    fun `a deduction is drawn with a minus sign and no thousands separator`() {
        // `formatFixed` is the invoice-line form: two decimals always, so a column of
        // statement figures lines up. The thousands separator is absent platform-wide.
        val commission = statement().lines.first { it.label.startsWith("Platform commission") }
        assertThat(commission.amount).isEqualTo("−৳150.00")
    }

    @Test
    fun `a credit is drawn without a sign`() {
        val share = statement().lines.first { it.label.startsWith("Small-order") }
        assertThat(share.amount).isEqualTo("৳5.00")
        assertThat(share.tone).isEqualTo(Tone.CREDIT)
    }

    @Test
    fun `a refused date shows the reason the API gave`() = runTest {
        val model = vm(
            FakeVendorApi(
                statementOf = { _, _ ->
                    ApiResult.Err(
                        ApiError.Refused(
                            status = 400,
                            code = "VALIDATION",
                            message = "vendor statements are issued on Saturday",
                        ),
                    )
                },
            ),
            this,
        )
        model.refresh("2026-12-03")
        runCurrent()

        assertThat((model.state.value as StatementState.Failed).message)
            .isEqualTo("vendor statements are issued on Saturday")
    }

    @Test
    fun `offline says the statement is not on the device`() = runTest {
        val model = vm(
            FakeVendorApi(statementOf = { _, _ -> ApiResult.Err(ApiError.Offline("no route")) }),
            this,
        )
        model.refresh()
        runCurrent()

        assertThat((model.state.value as StatementState.Failed).message).contains("not on this device")
    }
}
