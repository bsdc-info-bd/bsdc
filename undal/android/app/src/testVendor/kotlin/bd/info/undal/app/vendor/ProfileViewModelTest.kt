package bd.info.undal.app.vendor

import bd.info.undal.app.core.Hours
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.DayHoursDto
import bd.info.undal.app.vendor.data.KycRowDto
import bd.info.undal.app.vendor.data.KycView
import bd.info.undal.app.vendor.data.ScheduleDto
import bd.info.undal.app.vendor.data.StoreDto
import bd.info.undal.app.vendor.profile.ProfileViewModel
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * V6's hours editor and V1's KYC status.
 *
 * The editor's job is to say *before* saving whether the week clears the rule, so the
 * tests are about the verdict being live, the save sending only `schedule`, and the KYC
 * line telling a rejected vendor *why* — because a vendor told only "rejected" sends the
 * same document again.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ProfileViewModelTest {

    private fun openDay(from: String = "10:00", to: String = "22:00") =
        DayHoursDto(open = true, from = from, to = to)

    private fun store(
        status: String = "approved",
        schedule: ScheduleDto = ScheduleDto(
            sat = openDay(), sun = openDay(), mon = openDay(),
            tue = openDay(), wed = openDay(), thu = openDay(),
            fri = DayHoursDto(open = false, from = "10:00", to = "22:00"),
        ),
    ) = StoreDto(id = "store-1", name = "Bismillah Biryani", status = status, schedule = schedule)

    @Test
    fun `a saved six-day week arrives valid`() = runTest {
        val api = FakeVendorApi(store = { ApiResult.Ok(store()) })
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        val state = model.state.value
        assertThat(state.verdict.valid).isTrue()
        assertThat(state.verdict.qualifyingDays).isEqualTo(6)
        assertThat(state.canGoLive).isTrue()
        assertThat(state.statusLine).isEqualTo("Live on Undal")
        assertThat(state.dirty).isFalse()
    }

    @Test
    fun `closing a day updates the verdict while typing`() = runTest {
        val api = FakeVendorApi(store = { ApiResult.Ok(store()) })
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        // Close two days: six becomes four, which is below the five-day floor.
        model.toggleDay("sat")
        model.toggleDay("sun")

        val state = model.state.value
        assertThat(state.dirty).isTrue()
        assertThat(state.verdict.qualifyingDays).isEqualTo(4)
        assertThat(state.verdict.valid).isFalse()
        // The reason is on screen before Save is even tapped, which is the whole point.
        assertThat(state.verdict.summary).contains("4 of 5")
    }

    @Test
    fun `stepping a closing time moves it fifteen minutes and wraps`() = runTest {
        val api = FakeVendorApi(store = { ApiResult.Ok(store()) })
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.step("sat", closing = true, deltaMinutes = 15)
        assertThat(model.state.value.week.getValue("sat").to).isEqualTo("22:15")

        // 23:45 + 15 is midnight, not an invalid 24:00 — a shop that closes at
        // midnight is stored as 00:00.
        model.step("mon", closing = true, deltaMinutes = -15) // 21:45
        repeat(9) { model.step("mon", closing = true, deltaMinutes = 15) }
        val mon = model.state.value.week.getValue("mon").to
        assertThat(Hours.minutesOf(mon)).isNotNull()
    }

    @Test
    fun `apply-to-all copies one day's hours onto the other open days`() = runTest {
        val api = FakeVendorApi(store = { ApiResult.Ok(store()) })
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.step("sat", closing = false, deltaMinutes = -60) // 09:00
        model.applyToAll("sat")

        val week = model.state.value.week
        assertThat(week.getValue("sun").from).isEqualTo("09:00")
        assertThat(week.getValue("thu").from).isEqualTo("09:00")
        // A closed day keeps its own hours, so re-opening it is still one tap.
        assertThat(week.getValue("fri").open).isFalse()
    }

    @Test
    fun `saving with a valid week says so in three words`() = runTest {
        var sent: Map<String, Hours.Day>? = null
        val api = FakeVendorApi(
            store = { ApiResult.Ok(store()) },
            scheduleSave = { _, week ->
                sent = week
                ApiResult.Ok(store())
            },
        )
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.toggleDay("fri") // reopen Friday: seven valid days
        model.save()
        runCurrent()

        assertThat(sent).isNotNull()
        assertThat(sent!!.getValue("fri").open).isTrue()
        val state = model.state.value
        assertThat(state.message).isEqualTo("Hours saved.")
        assertThat(state.dirty).isFalse()
    }

    @Test
    fun `saving an invalid week still saves, and says what is wrong`() = runTest {
        val api = FakeVendorApi(
            store = { ApiResult.Ok(store()) },
            scheduleSave = { _, _ -> ApiResult.Ok(store()) },
        )
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        model.toggleDay("sat")
        model.toggleDay("sun")
        model.save()
        runCurrent()

        // The save went through: refusing it would lose the hours the vendor *did*
        // type. The verdict is what blocks going live, and it is in the message.
        val state = model.state.value
        assertThat(state.dirty).isFalse()
        assertThat(state.message).contains("Saved.")
        assertThat(state.message).contains("4 of 5")
    }

    @Test
    fun `a rejected KYC carries the admin's reason verbatim`() = runTest {
        val api = FakeVendorApi(
            store = { ApiResult.Ok(store(status = "pending")) },
            kycStatus = {
                ApiResult.Ok(
                    KycView(
                        latest = KycRowDto(
                            kind = "vendor_restaurant",
                            status = "rejected",
                            reason = "the trade licence is expired",
                        ),
                    ),
                )
            },
        )
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        val kyc = model.state.value.kyc
        assertThat(kyc).isNotNull()
        assertThat(kyc!!.line).isEqualTo("Rejected: the trade licence is expired")
    }

    @Test
    fun `a KYC failure does not blank the hours`() = runTest {
        val api = FakeVendorApi(
            store = { ApiResult.Ok(store()) },
            kycStatus = { ApiResult.Err(ApiError.Offline("offline")) },
        )
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        val state = model.state.value
        // The two reads are independent: a vendor can still fix their hours when the
        // status endpoint is down.
        assertThat(state.loading).isFalse()
        assertThat(state.week).isNotEmpty()
        assertThat(state.kyc).isNull()
    }

    @Test
    fun `a store with no schedule starts from the default week`() = runTest {
        val api = FakeVendorApi(store = { ApiResult.Ok(StoreDto(id = "store-1", name = "New Kitchen")) })
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        assertThat(model.state.value.week).hasSize(7)
        assertThat(model.state.value.week.getValue("fri").open).isFalse()
    }

    @Test
    fun `a suspended store says so rather than showing live`() = runTest {
        val api = FakeVendorApi(store = { ApiResult.Ok(store(status = "suspended")) })
        val model = ProfileViewModel(api, this, { "store-1" })
        model.refresh()
        runCurrent()

        assertThat(model.state.value.statusLine).isEqualTo("Suspended — contact support")
    }
}
