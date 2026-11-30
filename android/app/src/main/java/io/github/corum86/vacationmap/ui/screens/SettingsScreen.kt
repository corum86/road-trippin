package io.github.corum86.vacationmap.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.corum86.vacationmap.data.LocalServices
import io.github.corum86.vacationmap.data.SignInResult
import io.github.corum86.vacationmap.data.SyncStatus
import io.github.corum86.vacationmap.data.readTextFile
import io.github.corum86.vacationmap.data.writeTextFile
import io.github.corum86.vacationmap.i18n.Lang
import io.github.corum86.vacationmap.i18n.LocalTranslator
import io.github.corum86.vacationmap.logic.AspectRatioId
import io.github.corum86.vacationmap.logic.ExportOptions
import io.github.corum86.vacationmap.logic.InvalidVacationDataException
import io.github.corum86.vacationmap.logic.exportAspectLabel
import io.github.corum86.vacationmap.model.AppJson
import io.github.corum86.vacationmap.model.VacationMapData
import io.github.corum86.vacationmap.ui.components.ButtonTone
import io.github.corum86.vacationmap.ui.components.Icon
import io.github.corum86.vacationmap.ui.components.SectionLabel
import io.github.corum86.vacationmap.ui.components.SegmentOption
import io.github.corum86.vacationmap.ui.components.Segmented
import io.github.corum86.vacationmap.ui.components.VmButton
import io.github.corum86.vacationmap.ui.components.VmText
import io.github.corum86.vacationmap.ui.components.VmTextFieldSmall
import io.github.corum86.vacationmap.ui.components.card
import io.github.corum86.vacationmap.ui.theme.VmColors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

private val QUALITIES = listOf(2, 3, 4)

// exported files are meant to be read (and edited) by people too
private val PrettyJson = Json(AppJson) {
    prettyPrint = true
    prettyPrintIndent = "  "
}

/** A question the shell asks in a dialog before running `onConfirm`. */
class ConfirmRequest(val title: String, val body: String?, val confirmLabel: String, val onConfirm: () -> Unit)

/** The Settings tab: account, language, map image export and data. */
@Composable
fun SettingsScreen(
    data: VacationMapData,
    exportOptions: ExportOptions,
    onExportOptionsChange: (ExportOptions) -> Unit,
    exporting: Boolean,
    onExport: () -> Unit,
    onReset: () -> Unit,
) {
    val t = LocalTranslator.current
    val services = LocalServices.current
    val lang by services.language.lang.collectAsState()
    val syncStatus by services.cloudSync.status.collectAsState()
    val accounts = syncStatus != SyncStatus.Unavailable
    val signedIn = services.cloudSync.user.collectAsState().value != null

    Column(
        Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(bottom = 110.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        // the sections' gap follows the title, so it brings no bottom padding of its own
        ScreenTitle(t("tabs.settings"), bottomPadding = 0.dp)

        if (accounts) {
            SettingsSection(t("account.title")) {
                AccountCard(syncStatus)
                if (!signedIn) SettingsHint(t("account.hint"))
            }
        }

        SettingsSection(t("settings.language")) {
            Segmented(
                options = listOf(SegmentOption(Lang.En, t("lang.english")), SegmentOption(Lang.El, t("lang.greek"))),
                selected = lang,
                onSelect = { services.language.set(it) },
            )
        }

        SettingsSection(t("export.button")) {
            Column(Modifier.fillMaxWidth().card().padding(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                OptionGroup(t("export.aspect")) {
                    for (aspect in AspectRatioId.entries) {
                        OptionButton(
                            exportAspectLabel(aspect, exportOptions.orientation, t, withOrientation = false),
                            active = exportOptions.aspect == aspect,
                            onClick = { onExportOptionsChange(exportOptions.copy(aspect = aspect)) },
                        )
                    }
                }
                OptionGroup(t("export.qualityLabel")) {
                    for (quality in QUALITIES) {
                        OptionButton(
                            "${quality}x",
                            active = exportOptions.quality == quality,
                            onClick = { onExportOptionsChange(exportOptions.copy(quality = quality)) },
                        )
                    }
                }
                VmButton(
                    if (exporting) t("export.exporting") else t("export.short"),
                    onExport,
                    Modifier.fillMaxWidth(),
                    ButtonTone.Coral,
                    icon = "download",
                    enabled = !exporting,
                )
            }
        }

        SettingsSection(t("settings.data")) {
            DataControls(data, onReset)
            if (!signedIn) SettingsHint(t("settings.dataHint"))
        }
    }
}

/** The round sun-coloured badge that stands for the home base. */
@Composable
fun HomeBadge(size: Dp, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(size)
            .background(Brush.linearGradient(listOf(VmColors.HomeGradientStart, VmColors.AccentSoft)), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon("star", size = size * 0.5f, filled = true, tint = Color.White)
    }
}

@Composable
private fun SettingsSection(label: String, content: @Composable () -> Unit) {
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionLabel(label, Modifier.padding(horizontal = 4.dp))
        content()
    }
}

@Composable
private fun SettingsHint(text: String) =
    VmText(text, Modifier.padding(horizontal = 4.dp), size = 12.sp, color = VmColors.TextMuted)

@Composable
private fun OptionGroup(label: String, options: @Composable RowScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        VmText(label, size = 13.sp, weight = FontWeight.SemiBold, color = VmColors.TextMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), content = options)
    }
}

/** A Settings option: one of a row of equal buttons, or (with `wrap`) one sized to its label. */
@Composable
private fun RowScope.OptionButton(
    label: String,
    active: Boolean = false,
    color: Color = VmColors.Text,
    enabled: Boolean = true,
    wrap: Boolean = false,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(12.dp)
    Box(
        Modifier
            .then(if (wrap) Modifier else Modifier.weight(1f))
            .height(36.dp)
            .alpha(if (enabled) 1f else 0.6f)
            .clip(shape)
            .background(if (active) VmColors.Accent2Tint else VmColors.Surface)
            .border(1.dp, if (active) Color(0x800FA9A0) else VmColors.Border, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { selected = active }
            .padding(horizontal = if (wrap) 14.dp else 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        VmText(label, size = 13.sp, weight = FontWeight.SemiBold, color = if (active) VmColors.Accent2 else color, maxLines = 1)
    }
}

private fun signInErrorKey(result: SignInResult): String = when (result) {
    SignInResult.InvalidEmail -> "account.error.invalidEmail"
    SignInResult.WeakPassword -> "account.error.weakPassword"
    SignInResult.EmailTaken -> "account.error.emailTaken"
    SignInResult.InvalidCredentials -> "account.error.invalidCredentials"
    SignInResult.UseGoogle -> "account.error.useGoogle"
    SignInResult.UsePassword -> "account.error.usePassword"
    SignInResult.TooManyAttempts -> "account.error.tooManyAttempts"
    SignInResult.GoogleFailed -> "account.error.google"
    SignInResult.Outdated -> "sync.status.outdated"
    SignInResult.Ok, SignInResult.Conflict, SignInResult.Failed -> "account.error.failed"
}

/**
 * The account: signing in or up while signed out, and the cloud save status
 * with a way out while signed in.
 */
@Composable
private fun AccountCard(status: SyncStatus) {
    val t = LocalTranslator.current
    val services = LocalServices.current
    val sync = services.cloudSync
    val context = LocalContext.current
    val user by sync.user.collectAsState()
    val expired by sync.expired.collectAsState()
    val conflict by sync.conflict.collectAsState()
    val googleClientId by sync.googleClientId.collectAsState()
    val scope = rememberCoroutineScope()
    var registering by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmingSignOut by remember { mutableStateOf(false) }

    fun run(request: suspend () -> SignInResult?) {
        error = null
        busy = true
        scope.launch {
            try {
                when (val result = request()) {
                    // null: the user backed out of it
                    null -> Unit
                    SignInResult.Ok, SignInResult.Conflict -> password = ""
                    else -> error = signInErrorKey(result)
                }
            } finally {
                busy = false
            }
        }
    }

    fun submit() {
        if (busy || email.isBlank() || password.isEmpty()) return
        run { if (registering) sync.register(email, password) else sync.signIn(email, password) }
    }

    fun signInWithGoogle(clientId: String) = run {
        val credential = try {
            services.googleSignIn.idToken(context, clientId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // no Google Play services, no Google account, or this build isn't registered with Google
            return@run SignInResult.GoogleFailed
        }
        credential?.let { sync.signInWithGoogle(it) }
    }

    fun signOut() {
        error = null
        busy = true
        scope.launch {
            try {
                if (!sync.signOut()) error = "account.error.signOutFailed"
            } finally {
                busy = false
                confirmingSignOut = false
            }
        }
    }

    Column(Modifier.fillMaxWidth().card().padding(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        val account = user
        val waiting = conflict
        if (account != null) {
            val tone = when (status) {
                SyncStatus.Synced -> Color(0xFF16A34A)
                SyncStatus.Connecting, SyncStatus.Saving -> VmColors.TextMuted
                else -> VmColors.Amber
            }
            if (status != SyncStatus.SignedOut && status != SyncStatus.Unavailable) {
                StatusLine(t("sync.status.${status.id}"), tone)
            }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                VmText(t("account.signedInAs"), size = 13.sp, weight = FontWeight.SemiBold, color = VmColors.TextMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    VmText(account.email, Modifier.weight(1f), size = 14.sp, weight = FontWeight.SemiBold)
                    if (!confirmingSignOut) OptionButton(t("account.signOut"), wrap = true) { confirmingSignOut = true }
                }
            }
            if (confirmingSignOut) {
                val unsaved = if (status != SyncStatus.Synced) " " + t("account.confirmSignOutUnsaved") else ""
                InlineConfirm(
                    title = null,
                    body = t("account.confirmSignOut") + unsaved,
                    confirmLabel = t("account.signOut"),
                    enabled = !busy,
                    onCancel = { confirmingSignOut = false },
                    onConfirm = ::signOut,
                )
            }
        } else if (waiting != null) {
            InlineConfirm(
                title = t("account.conflictTitle"),
                body = t("account.conflict", "email" to waiting.email),
                confirmLabel = t("account.conflictAction"),
                onCancel = { sync.resolveConflict(false) },
                onConfirm = { sync.resolveConflict(true) },
            )
        } else {
            if (expired) StatusLine(t("account.expired"), VmColors.Amber)
            Segmented(
                options = listOf(SegmentOption(false, t("account.signIn")), SegmentOption(true, t("account.register"))),
                selected = registering,
                onSelect = {
                    registering = it
                    error = null
                },
            )
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                VmTextFieldSmall(
                    email,
                    { email = it },
                    placeholder = t("account.email"),
                    keyboardType = KeyboardType.Email,
                    capitalization = KeyboardCapitalization.None,
                )
                VmTextFieldSmall(
                    password,
                    { password = it },
                    placeholder = if (registering) t("account.passwordHint") else t("account.password"),
                    password = true,
                    onDone = ::submit,
                )
            }
            VmButton(
                if (registering) t("account.register") else t("account.signIn"),
                ::submit,
                Modifier.fillMaxWidth(),
                if (busy || email.isBlank() || password.isEmpty()) ButtonTone.Faint else ButtonTone.Primary,
                enabled = !busy && email.isNotBlank() && password.isNotEmpty(),
            )
            googleClientId?.let { clientId ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).height(1.dp).background(VmColors.Border))
                    VmText(t("account.or"), size = 12.sp, color = VmColors.TextMuted)
                    Box(Modifier.weight(1f).height(1.dp).background(VmColors.Border))
                }
                Row {
                    OptionButton(t("account.google"), enabled = !busy) { signInWithGoogle(clientId) }
                }
            }
        }
        error?.let { FormError(t(it)) }
    }
}

@Composable
private fun StatusLine(text: String, tone: Color) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).background(tone, CircleShape))
        VmText(text, size = 13.sp, weight = FontWeight.SemiBold, color = tone)
    }
}

/** A question asked inside a card, where a dialog would hide what it is about. */
@Composable
private fun InlineConfirm(
    title: String?,
    body: String,
    confirmLabel: String,
    enabled: Boolean = true,
    onCancel: () -> Unit,
    onConfirm: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (title != null) VmText(title, size = 13.sp, weight = FontWeight.Bold)
        VmText(body, size = 13.sp, color = VmColors.TextMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OptionButton(LocalTranslator.current("form.cancel"), enabled = enabled, onClick = onCancel)
            OptionButton(confirmLabel, color = VmColors.Danger, enabled = enabled, onClick = onConfirm)
        }
    }
}

/** Export the data as a JSON file, import one, or clear the app. */
@Composable
private fun DataControls(data: VacationMapData, onReset: () -> Unit) {
    val t = LocalTranslator.current
    val context = LocalContext.current
    val store = LocalServices.current.store
    val scope = rememberCoroutineScope()
    var importError by remember { mutableStateOf<String?>(null) }

    val exportFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            try {
                writeTextFile(context, uri, PrettyJson.encodeToString(VacationMapData.serializer(), data))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                importError = t("data.readFailed")
            }
        }
    }
    val importFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            importError = try {
                val text = readTextFile(context, uri)
                try {
                    store.replaceAllData(AppJson.parseToJsonElement(text))
                    null
                } catch (_: InvalidVacationDataException) {
                    t("data.invalidFormat")
                } catch (_: Exception) {
                    t("data.importFailed")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                t("data.readFailed")
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OptionButton(t("data.export")) { exportFile.launch("vacation-data-${System.currentTimeMillis()}.json") }
            OptionButton(t("data.import")) {
                importError = null
                // some file managers label JSON as plain text or as "any file"
                importFile.launch(arrayOf("application/json", "text/*", "application/octet-stream"))
            }
            OptionButton(t("data.reset"), color = VmColors.Danger, onClick = onReset)
        }
        importError?.let { FormError(it) }
    }
}
