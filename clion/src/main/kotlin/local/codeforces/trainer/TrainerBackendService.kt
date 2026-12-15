package local.codeforces.trainer

import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.credentialStore.CredentialAttributes
import com.intellij.credentialStore.Credentials
import com.intellij.ide.BrowserUtil
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.ide.passwordSafe.PasswordSafe
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.Logger
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.TextEditor
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.Key
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import com.intellij.ui.ColorUtil
import com.intellij.ui.JBColor
import com.intellij.util.ui.UIUtil
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import javax.swing.UIManager

@Service(Service.Level.APP)
class TrainerBackendService : Disposable {
    data class PanelState(
        val id: String,
        val type: String,
        var title: String,
        var url: String,
        var active: Boolean,
        var revision: Long
    )

    companion object {
        private const val PLUGIN_ID = "local.codeforces.trainer.clion"
        private val URI_KEY = Key.create<String>("codeforces.trainer.uri")
        private val LOG = Logger.getInstance(TrainerBackendService::class.java)
        fun getInstance(): TrainerBackendService = service()
    }

    private val gson = Gson()
    private val random = SecureRandom()
    private val ideToken = token()
    private val uiToken = token()
    private val httpClient = HttpClient.newBuilder().build()
    private val serverExecutor = Executors.newCachedThreadPool()
    private val syncExecutor = Executors.newSingleThreadScheduledExecutor()
    private val panels = ConcurrentHashMap<String, PanelState>()
    private val untitledFiles = ConcurrentHashMap<String, LightVirtualFile>()
    @Volatile private var window: TrainerWindow? = null
    @Volatile private var process: Process? = null
    @Volatile private var nodeBaseUrl: String? = null
    @Volatile private var syncFuture: ScheduledFuture<*>? = null
    private val server: HttpServer

    init {
        server = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0)
        server.executor = serverExecutor
        server.createContext("/") { exchange -> handle(exchange) }
        server.start()
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                scheduleEditorSync()
            }
        }, this)
    }

    val port: Int get() = server.address.port

    fun registerWindow(newWindow: TrainerWindow) {
        window = newWindow
        Disposer.register(newWindow, Disposable { if (window === newWindow) window = null })
        startBackend()
        panels.values.sortedBy { it.id }.forEach { newWindow.onPanelEvent("created", it) }
        scheduleEditorSync()
    }

    fun currentProject(): Project? = window?.project

    fun showToolWindow() {
        ApplicationManager.getApplication().invokeLater { window?.show() }
    }

    @Synchronized
    fun startBackend() {
        process?.takeIf { it.isAlive }?.let { return }
        val plugin = com.intellij.ide.plugins.PluginManagerCore.getPlugin(
            com.intellij.openapi.extensions.PluginId.getId(PLUGIN_ID)
        ) ?: error("Codeforces Trainer plugin path is unavailable")
        val root = plugin.pluginPath
        val node = root.resolve("runtime/win-x64/node.exe")
        val backend = root.resolve("backend/host.cjs")
        if (!Files.isRegularFile(node) || !Files.isRegularFile(backend)) {
            notifyUser("当前安装包不包含 Windows x64 运行时要件，请使用对应的 CLion 安装包。", NotificationType.ERROR)
            return
        }
        val storage = Path.of(com.intellij.openapi.application.PathManager.getConfigPath(), "codeforces-trainer")
        Files.createDirectories(storage)
        val command = listOf(
            node.toString(), backend.toString(),
            "--storage", storage.toString(), "--extension", root.toString(),
            "--ide-port", port.toString(), "--ide-token", ideToken, "--ui-token", uiToken
        )
        try {
            val started = ProcessBuilder(command).redirectErrorStream(true).start()
            process = started
            Thread({
                started.inputStream.bufferedReader().forEachLine { line ->
                    LOG.info("[Codeforces Trainer] $line")
                    if (line.startsWith("CODEFORCES_TRAINER_READY ")) {
                        val ready = JsonParser.parseString(line.removePrefix("CODEFORCES_TRAINER_READY ")).asJsonObject
                        nodeBaseUrl = ready.get("url").asString
                    }
                }
            }, "CodeforcesTrainer-Node").apply { isDaemon = true; start() }
            Thread({
                val code = started.waitFor()
                nodeBaseUrl = null
                if (code != 0) LOG.warn("Codeforces Trainer backend exited with $code")
            }, "CodeforcesTrainer-Exit").apply { isDaemon = true; start() }
        } catch (error: Exception) {
            LOG.error("Cannot start Codeforces Trainer backend", error)
            notifyUser("CLion 适配层启动失败：${error.message}", NotificationType.ERROR)
        }
    }

    fun scheduleEditorSync() {
        syncFuture?.cancel(false)
        syncFuture = syncExecutor.schedule({
            try { syncEditors() } catch (error: Exception) { LOG.debug("Editor sync failed", error) }
        }, 120, TimeUnit.MILLISECONDS)
    }

    private fun syncEditors() {
        val project = currentProject() ?: return
        val snapshots = onEdt {
            val manager = FileEditorManager.getInstance(project)
            val activeDocument = manager.selectedTextEditor?.document
            manager.selectedEditors.mapNotNull { editor ->
                val document = (editor as? TextEditor)?.editor?.document ?: return@mapNotNull null
                snapshot(editor.file, document, active = document === activeDocument, visible = true)
            }
        }
        nodeRequest("/document", "POST", gson.toJson(mapOf("documents" to snapshots)))
    }

    fun activatePanel(id: String) {
        nodeRequest("/panel/$id/activate", "POST", "{}")
    }

    fun disposePanel(id: String) {
        nodeRequest("/panel/$id/dispose", "POST", "{}")
        panels.remove(id)
    }

    fun nodeRequest(path: String, method: String = "GET", body: String = ""): JsonObject {
        startBackend()
        val base = waitForNode()
        val requestBuilder = HttpRequest.newBuilder(URI.create("$base$path?token=$uiToken"))
            .header("Authorization", "Bearer $uiToken")
            .timeout(java.time.Duration.ofSeconds(135))
        if (method == "GET") requestBuilder.GET()
        else requestBuilder.method(method, HttpRequest.BodyPublishers.ofString(body))
        val response = httpClient.send(requestBuilder.build(), HttpResponse.BodyHandlers.ofString())
        val result = JsonParser.parseString(response.body()).asJsonObject
        if (response.statusCode() !in 200..299) error(result.get("error")?.asString ?: "Node adapter error")
        return result
    }

    private fun waitForNode(): String {
        repeat(150) {
            nodeBaseUrl?.let { return it }
            Thread.sleep(100)
        }
        error("CLion 适配层启动超时，请查看 IDE 日志。")
    }

    private fun handle(exchange: HttpExchange) {
        try {
            if (exchange.requestHeaders.getFirst("Authorization") != "Bearer $ideToken") {
                respond(exchange, 403, mapOf("ok" to false, "error" to "Forbidden"))
                return
            }
            val path = exchange.requestURI.path
            val request = if (exchange.requestMethod == "GET") JsonObject() else JsonParser.parseReader(
                InputStreamReader(exchange.requestBody, StandardCharsets.UTF_8)
            ).asJsonObject
            val result = when (path) {
                "/health" -> mapOf("ok" to true)
                "/panel" -> panelEvent(request)
                "/dialog" -> dialog(request)
                "/open-file" -> openFile(request)
                "/open-untitled" -> openUntitled(request)
                "/close-file" -> closeFile(request)
                "/external" -> {
                    BrowserUtil.browse(request.get("url").asString)
                    mapOf("ok" to true)
                }
                "/clipboard/write" -> {
                    onEdt { CopyPasteManager.getInstance().setContents(StringSelection(request.get("value").asString)) }
                    mapOf("ok" to true)
                }
                "/clipboard/read" -> mapOf("ok" to true, "value" to onEdt {
                    CopyPasteManager.getInstance().getContents<String>(DataFlavor.stringFlavor).orEmpty()
                })
                "/secret/get" -> mapOf("ok" to true, "value" to (PasswordSafe.instance.getPassword(credentials(request.get("key").asString)) ?: ""))
                "/secret/store" -> {
                    val key = request.get("key").asString
                    PasswordSafe.instance.set(credentials(key), Credentials(key, request.get("value").asString))
                    mapOf("ok" to true)
                }
                "/secret/delete" -> {
                    PasswordSafe.instance.set(credentials(request.get("key").asString), null)
                    mapOf("ok" to true)
                }
                "/notify" -> {
                    notifyUser(request.get("message").asString, notificationType(request.get("level")?.asString))
                    mapOf("ok" to true)
                }
                "/theme" -> theme()
                else -> mapOf("ok" to false, "error" to "Unknown endpoint")
            }
            respond(exchange, if (result["ok"] == false) 404 else 200, result)
        } catch (error: Exception) {
            LOG.warn("Codeforces Trainer IDE request failed", error)
            respond(exchange, 500, mapOf("ok" to false, "error" to (error.message ?: error.javaClass.simpleName)))
        }
    }

    private fun panelEvent(request: JsonObject): Map<String, Any> {
        val event = request.get("event").asString
        val data = request.getAsJsonObject("panel")
        val id = data.get("id").asString
        if (event == "disposed") {
            panels.remove(id)
            ApplicationManager.getApplication().invokeLater { window?.onPanelEvent(event, PanelState(id, "", "", "", false, 0)) }
            return mapOf("ok" to true)
        }
        val state = panels.compute(id) { _, old ->
            PanelState(
                id, data.get("type").asString, data.get("title").asString,
                data.get("url").asString, data.get("active").asBoolean, data.get("revision").asLong
            ).also { if (old == null && event == "updated") it.revision = data.get("revision").asLong }
        }!!
        ApplicationManager.getApplication().invokeLater { window?.onPanelEvent(event, state) }
        return mapOf("ok" to true)
    }

    private fun dialog(request: JsonObject): Map<String, Any?> {
        val project = currentProject() ?: error("请先打开一个 CLion 项目。")
        return when (request.get("kind").asString) {
            "input" -> {
                val title = request.get("title").asString
                val prompt = request.get("prompt").asString
                val value = onEdt {
                    if (request.get("password").asBoolean) Messages.showPasswordDialog(project, prompt, title, null)
                    else Messages.showInputDialog(project, prompt, title, null, request.get("value").asString, null)
                }
                mapOf("ok" to true, "value" to value)
            }
            "message" -> {
                val actions = request.getAsJsonArray("actions").map { it.asString }.toTypedArray()
                val index = onEdt {
                    Messages.showDialog(
                        project, request.get("message").asString, "Codeforces Trainer", actions, 0,
                        when (request.get("level").asString) {
                            "error" -> Messages.getErrorIcon()
                            "warning" -> Messages.getWarningIcon()
                            else -> Messages.getInformationIcon()
                        }
                    )
                }
                mapOf("ok" to true, "selection" to actions.getOrNull(index))
            }
            "quickPick" -> {
                val items = request.getAsJsonArray("items")
                val labels = items.map { item ->
                    val entry = item.asJsonObject
                    listOf(entry.get("label").asString, entry.get("description")?.asString, entry.get("detail")?.asString)
                        .filter { !it.isNullOrBlank() }.joinToString("  —  ")
                }.toTypedArray()
                val index = onEdt {
                    Messages.showChooseDialog(project, "请选择一项", request.get("title").asString, null, labels, labels.firstOrNull())
                }
                mapOf("ok" to true, "index" to index.takeIf { it >= 0 })
            }
            "openFile" -> {
                val descriptor = com.intellij.openapi.fileChooser.FileChooserDescriptor(true, false, false, false, false, false)
                    .withTitle(request.get("title").asString)
                    .withFileFilter { file -> file.extension?.lowercase() in setOf("c", "cc", "cpp", "cxx", "h", "hh", "hpp", "py", "java") }
                val file = onEdt { com.intellij.openapi.fileChooser.FileChooser.chooseFile(descriptor, project, null) }
                mapOf("ok" to true, "paths" to (file?.let { listOf(it.path) } ?: emptyList()))
            }
            else -> error("Unknown dialog")
        }
    }

    private fun openFile(request: JsonObject): Map<String, Any?> {
        val project = currentProject() ?: error("请先打开一个 CLion 项目。")
        val path = request.get("path").asString
        val file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(Path.of(path))
            ?: error("源码文件不存在：$path")
        return openInEditor(project, file, null, request.get("focus")?.asBoolean ?: true)
    }

    private fun openUntitled(request: JsonObject): Map<String, Any?> {
        val project = currentProject() ?: error("请先打开一个 CLion 项目。")
        val uri = request.get("uri").asString
        val file = untitledFiles.computeIfAbsent(uri) {
            val name = request.get("name").asString
            val fileType = FileTypeManager.getInstance().getFileTypeByFileName(name)
            LightVirtualFile(name, fileType, request.get("content").asString).also { it.putUserData(URI_KEY, uri) }
        }
        return openInEditor(project, file, uri, request.get("focus")?.asBoolean ?: true)
    }

    private fun openInEditor(project: Project, file: VirtualFile, uri: String?, focus: Boolean): Map<String, Any?> {
        if (uri != null) file.putUserData(URI_KEY, uri)
        val document = onEdt {
            FileEditorManager.getInstance(project).openFile(file, focus)
            FileDocumentManager.getInstance().getDocument(file)
        } ?: error("无法在 CLion 编辑器中打开源码。")
        return snapshot(file, document, active = true, visible = true, forcedUri = uri)
    }

    private fun closeFile(request: JsonObject): Map<String, Any> {
        val project = currentProject() ?: return mapOf("ok" to true)
        val uri = request.get("uri").asString
        val path = request.get("path")?.asString
        onEdt {
            val manager = FileEditorManager.getInstance(project)
            manager.openFiles.filter { fileUri(it) == uri || it.path == path }.forEach { manager.closeFile(it) }
        }
        return mapOf("ok" to true)
    }

    private fun snapshot(file: VirtualFile?, document: Document, active: Boolean, visible: Boolean, forcedUri: String? = null): Map<String, Any?> {
        return mapOf(
            "uri" to (forcedUri ?: file?.let { fileUri(it) } ?: ""),
            "text" to document.text,
            "languageId" to (file?.extension ?: ""),
            "isDirty" to FileDocumentManager.getInstance().isDocumentUnsaved(document),
            "isClosed" to false,
            "active" to active,
            "visible" to visible
        )
    }

    private fun fileUri(file: VirtualFile): String {
        file.getUserData(URI_KEY)?.let { return it }
        return try { Path.of(file.path).toUri().toString() } catch (_: Exception) { file.url }
    }

    private fun theme(): Map<String, Any> = onEdt {
        val scheme = com.intellij.openapi.editor.colors.EditorColorsManager.getInstance().globalScheme
        fun hex(color: java.awt.Color?): String = color?.let { "#${ColorUtil.toHex(it)}" } ?: "#1e1f22"
        val background = scheme.defaultBackground
        val foreground = scheme.defaultForeground
        val button = UIManager.getColor("Button.default.startBackground") ?: JBColor(java.awt.Color(0x3574f0), java.awt.Color(0x3574f0))
        val colors = mapOf(
            "editor-background" to hex(background), "foreground" to hex(foreground),
            "sideBar-background" to hex(UIManager.getColor("ToolWindow.background") ?: background),
            "editorWidget-background" to hex(UIManager.getColor("Panel.background") ?: background),
            "panel-border" to hex(UIManager.getColor("Component.borderColor") ?: JBColor.border()),
            "descriptionForeground" to hex(UIManager.getColor("Label.disabledForeground") ?: foreground),
            "button-background" to hex(button), "button-foreground" to hex(UIManager.getColor("Button.default.foreground") ?: java.awt.Color.WHITE),
            "button-hoverBackground" to hex(UIManager.getColor("Button.default.hoverBackground") ?: button),
            "button-secondaryBackground" to hex(UIManager.getColor("Button.background") ?: background),
            "button-secondaryForeground" to hex(UIManager.getColor("Button.foreground") ?: foreground),
            "button-secondaryHoverBackground" to hex(UIManager.getColor("Button.hoverBackground") ?: background),
            "textLink-foreground" to hex(UIManager.getColor("Link.activeForeground") ?: button),
            "toolbar-hoverBackground" to hex(UIManager.getColor("Table.selectionBackground") ?: background),
            "charts-orange" to "#d99a45", "charts-green" to "#57965c", "charts-red" to "#e55765", "charts-purple" to "#a571e6",
            "textCodeBlock-background" to hex(UIManager.getColor("TextField.background") ?: background),
            "input-background" to hex(UIManager.getColor("TextField.background") ?: background),
            "input-foreground" to hex(UIManager.getColor("TextField.foreground") ?: foreground),
            "input-placeholderForeground" to hex(UIManager.getColor("TextField.inactiveForeground") ?: foreground),
            "focusBorder" to hex(UIManager.getColor("Component.focusColor") ?: button),
            "badge-background" to hex(UIManager.getColor("Label.infoBackground") ?: background),
            "badge-foreground" to hex(foreground), "errorForeground" to "#f75464", "editorWarning-foreground" to "#d99a45",
            "progressBar-background" to hex(UIManager.getColor("ProgressBar.trackColor") ?: background),
            "font-family" to "${UIUtil.getLabelFont().family}, sans-serif",
            "editor-font-family" to "${scheme.editorFontName}, monospace"
        )
        mapOf("ok" to true, "dark" to !JBColor.isBright(), "colors" to colors)
    }

    private fun notifyUser(message: String, type: NotificationType) {
        ApplicationManager.getApplication().invokeLater {
            NotificationGroupManager.getInstance().getNotificationGroup("Codeforces Trainer")
                .createNotification(message, type).notify(currentProject())
        }
    }

    private fun notificationType(level: String?): NotificationType = when (level) {
        "error" -> NotificationType.ERROR
        "warning" -> NotificationType.WARNING
        else -> NotificationType.INFORMATION
    }

    private fun credentials(key: String) = CredentialAttributes("Codeforces Trainer", key)

    private fun respond(exchange: HttpExchange, status: Int, value: Any) {
        val bytes = gson.toJson(value).toByteArray(StandardCharsets.UTF_8)
        exchange.responseHeaders.add("Content-Type", "application/json; charset=utf-8")
        exchange.responseHeaders.add("Cache-Control", "no-store")
        exchange.sendResponseHeaders(status, bytes.size.toLong())
        exchange.responseBody.use { it.write(bytes) }
    }

    private fun <T> onEdt(action: () -> T): T {
        if (ApplicationManager.getApplication().isDispatchThread) return action()
        val result = java.util.concurrent.atomic.AtomicReference<T>()
        ApplicationManager.getApplication().invokeAndWait({ result.set(action()) }, ModalityState.defaultModalityState())
        return result.get()
    }

    private fun token(): String = ByteArray(24).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }

    override fun dispose() {
        syncExecutor.shutdownNow()
        process?.destroy()
        process = null
        server.stop(0)
        serverExecutor.shutdownNow()
    }
}
