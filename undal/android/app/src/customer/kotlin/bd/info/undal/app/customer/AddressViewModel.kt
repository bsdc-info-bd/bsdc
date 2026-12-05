package bd.info.undal.app.customer

import bd.info.undal.app.core.AddressRules
import bd.info.undal.app.customer.data.AddressDto
import bd.info.undal.app.customer.data.AddressDraft
import bd.info.undal.app.customer.data.CustomerApiContract
import bd.info.undal.app.net.ApiResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * C11 — the address book.
 *
 * The form is validated on the device *and* on the server, and the device's copy exists
 * only to put the sentence next to the field that broke it. A customer who is told "the
 * address is invalid" under a form with four fields has to guess; one told "the third
 * digit is 3 to 9" under the phone field does not.
 */
data class AddressFormState(
    val label: String = "",
    val text: String = "",
    val phone: String = "",
    val lat: Double? = null,
    val lng: Double? = null,
    val saving: Boolean = false,
    val error: String? = null,
) {
    val labelProblem: String? get() = if (label.isBlank()) null else AddressRules.labelProblem(label)
    val textProblem: String? get() = if (text.isBlank()) null else AddressRules.textProblem(text)
    val phoneProblem: String? get() = if (phone.isBlank()) null else AddressRules.phoneProblem(phone)

    /** The pin is mandatory: routing needs a point, not a sentence. */
    val pinProblem: String? get() = if (lat == null || lng == null) {
        "Drop a pin so the rider can find the door."
    } else {
        null
    }

    val canSave: Boolean
        get() = !saving &&
            AddressRules.labelProblem(label) == null &&
            AddressRules.textProblem(text) == null &&
            AddressRules.phoneProblem(phone) == null &&
            lat != null && lng != null
}

class AddressViewModel(
    private val api: CustomerApiContract,
    private val scope: CoroutineScope,
) {
    private val _addresses = MutableStateFlow<List<AddressDto>>(emptyList())
    val addresses: StateFlow<List<AddressDto>> = _addresses.asStateFlow()

    private val _form = MutableStateFlow<AddressFormState?>(null)
    val form: StateFlow<AddressFormState?> = _form.asStateFlow()

    fun load() {
        scope.launch {
            when (val result = api.addresses()) {
                is ApiResult.Ok -> _addresses.value = result.value
                is ApiResult.Err -> Unit // the list's own empty state is honest enough
            }
        }
    }

    fun openForm() {
        _form.value = AddressFormState()
    }

    fun closeForm() {
        _form.value = null
    }

    fun setLabel(label: String) {
        _form.value = _form.value?.copy(label = label.take(AddressRules.MAX_LABEL))
    }

    fun setText(text: String) {
        _form.value = _form.value?.copy(text = text.take(AddressRules.MAX_TEXT))
    }

    fun setPhone(phone: String) {
        _form.value = _form.value?.copy(phone = phone.filter { it.isDigit() }.take(11))
    }

    /**
     * The map pin — the only field the form cannot validate alone.
     *
     * A `NaN` means the device has no position yet. Storing it would put a coordinate on
     * an address that routes to nowhere, so it is refused with the sentence that explains
     * what to do instead of silently accepted.
     */
    fun setPin(lat: Double, lng: Double) {
        val form = _form.value ?: return
        _form.value = when {
            lat.isNaN() || lng.isNaN() -> form.copy(
                error = "We do not have your position yet. Turn on location and try again.",
            )
            // A pin off the planet is a bug in the caller, not a place.
            lat !in -90.0..90.0 || lng !in -180.0..180.0 -> form.copy(
                error = "That location is not on Earth. Try again.",
            )
            else -> form.copy(lat = lat, lng = lng, error = null)
        }
    }

    fun save() {
        val form = _form.value ?: return
        if (!form.canSave) {
            _form.value = form.copy(error = "Check the highlighted fields.")
            return
        }
        val lat = form.lat ?: return
        val lng = form.lng ?: return

        _form.value = form.copy(saving = true, error = null)
        scope.launch {
            val draft = AddressDraft(
                label = form.label.trim(),
                address = form.text.trim(),
                lat = lat,
                lng = lng,
                phone = form.phone.trim(),
                isDefault = _addresses.value.isEmpty(),
            )
            when (val result = api.addAddress(draft)) {
                is ApiResult.Ok -> {
                    _addresses.value = _addresses.value + result.value
                    _form.value = null
                }
                is ApiResult.Err -> {
                    // Bound to a local first. `result.error` is a property of a type declared in
                    // another module, so Kotlin refuses to smart-cast it: the compiler cannot
                    // prove the property will not return something else on a second read.
                    val failure = result.error
                    _form.value = form.copy(
                        saving = false,
                        error = when (failure) {
                            is bd.info.undal.app.net.ApiError.Offline ->
                                "You are offline. The address was not saved."
                            is bd.info.undal.app.net.ApiError.Refused -> failure.message
                            else -> "We could not save that address. Try again."
                        },
                    )
                }
            }
        }
    }

    fun makeDefault(addressId: String) {
        scope.launch {
            when (val result = api.makeDefault(addressId)) {
                // One default, set locally: the server has already cleared the others,
                // and re-reading the whole book to learn that is a round trip for a flag.
                is ApiResult.Ok -> _addresses.value = _addresses.value.map {
                    it.copy(isDefault = it.id == addressId)
                }
                is ApiResult.Err -> Unit
            }
        }
    }
}
