package local.codeforces.trainer

import com.intellij.openapi.Disposable
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerEvent
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.content.Content
import com.intellij.ui.content.ContentManagerEvent
import com.intellij.ui.content.ContentManagerListener
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import java.awt.BorderLayout
import java.util.concurrent.ConcurrentHashMap
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.SwingConstants

class TrainerToolWindowFactory : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        TrainerBackendService.getInstance().registerWindow(TrainerWindow(project, toolWindow))
    }
}

class TrainerWindow(val project: Project, private val toolWindow: ToolWindow) : Disposable {
    private data class Entry(val content: Content, val browser: JBCefBrowser, var revision: Long)
    private val service = TrainerBackendService.getInstance()
    private val entries = ConcurrentHashMap<String, Entry>()
    private val removing = ConcurrentHashMap.newKeySet<String>()

    init {
        toolWindow.contentManager.addContentManagerListener(object : ContentManagerListener {
            override fun contentRemoved(event: ContentManagerEvent) {
                val id = entries.entries.firstOrNull { it.value.content === event.content }?.key ?: return
                val entry = entries.remove(id) ?: return
                entry.browser.dispose()
                if (!removing.remove(id)) service.disposePanel(id)
            }

            override fun selectionChanged(event: ContentManagerEvent) {
                val id = entries.entries.firstOrNull { it.value.content === event.content }?.key ?: return
                service.activatePanel(id)
            }
        })
        project.messageBus.connect(this).subscribe(FileEditorManagerListener.FILE_EDITOR_MANAGER, object : FileEditorManagerListener {
            override fun fileOpened(source: com.intellij.openapi.fileEditor.FileEditorManager, file: com.intellij.openapi.vfs.VirtualFile) {
                service.scheduleEditorSync()
            }

            override fun selectionChanged(event: FileEditorManagerEvent) {
                service.scheduleEditorSync()
            }
        })
        if (!JBCefApp.isSupported()) {
            val label = JLabel("<html><center>当前 CLion 未启用 JCEF。<br>请使用自带 JetBrains Runtime 的 CLion 后重试。</center></html>", SwingConstants.CENTER)
            val panel = JPanel(BorderLayout()).apply { add(label, BorderLayout.CENTER) }
            toolWindow.contentManager.addContent(ContentFactory.getInstance().createContent(panel, "Codeforces Trainer", false))
        }
    }

    fun show() {
        toolWindow.show(null)
    }

    fun onPanelEvent(event: String, state: TrainerBackendService.PanelState) {
        if (!JBCefApp.isSupported()) return
        if (event == "disposed") {
            entries.remove(state.id)?.let { entry ->
                removing.add(state.id)
                toolWindow.contentManager.removeContent(entry.content, true)
                entry.browser.dispose()
            }
            return
        }
        val existing = entries[state.id]
        if (existing == null) {
            val browser = JBCefBrowser.createBuilder().setOffScreenRendering(false).build()
            val content = ContentFactory.getInstance().createContent(browser.component, state.title, false).apply {
                isCloseable = state.type != "codeforcesTrainer.dashboard"
                preferredFocusableComponent = browser.component
            }
            entries[state.id] = Entry(content, browser, state.revision)
            toolWindow.contentManager.addContent(content)
            browser.loadURL(state.url)
            if (state.type == "codeforcesTrainer.dashboard" || state.active) {
                toolWindow.contentManager.setSelectedContent(content)
                toolWindow.show(null)
            }
        } else {
            existing.content.displayName = state.title
            if (existing.revision != state.revision) {
                existing.revision = state.revision
                existing.browser.loadURL(state.url)
            }
            if (event == "revealed") {
                toolWindow.contentManager.setSelectedContent(existing.content)
                toolWindow.show(null)
            }
        }
    }

    override fun dispose() {
        entries.values.forEach { it.browser.dispose() }
        entries.clear()
    }
}
