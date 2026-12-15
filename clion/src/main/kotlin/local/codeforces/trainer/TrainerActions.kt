package local.codeforces.trainer

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.Logger

abstract class TrainerCommandAction(private val command: String, private val showWindow: Boolean = false) : AnAction() {
    override fun actionPerformed(event: AnActionEvent) {
        val service = TrainerBackendService.getInstance()
        if (showWindow) service.showToolWindow()
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                service.nodeRequest("/command", "POST", com.google.gson.Gson().toJson(mapOf("command" to command, "args" to emptyList<Any>())))
            } catch (error: Exception) {
                Logger.getInstance(TrainerCommandAction::class.java).warn("Codeforces Trainer command failed", error)
                com.intellij.openapi.ui.Messages.showErrorDialog(event.project, error.message, "Codeforces Trainer")
            }
        }
    }

    class OpenDashboard : TrainerCommandAction("codeforcesTrainer.openDashboard", true)
    class SearchProblems : TrainerCommandAction("codeforcesTrainer.searchProblems", true)
    class SubmitCurrentFile : TrainerCommandAction("codeforcesTrainer.submit")
    class RefreshRecommendations : TrainerCommandAction("codeforcesTrainer.refreshRecommendations", true)
    class SetDeepSeekKey : TrainerCommandAction("codeforcesTrainer.setDeepSeekKey", true)
    class ClearDeepSeekKey : TrainerCommandAction("codeforcesTrainer.clearDeepSeekKey", true)
    class SetDeepLKey : TrainerCommandAction("codeforcesTrainer.setDeepLKey", true)
    class ClearDeepLKey : TrainerCommandAction("codeforcesTrainer.clearDeepLKey", true)
    class SetSession : TrainerCommandAction("codeforcesTrainer.setSession", true)
    class ImportSession : TrainerCommandAction("codeforcesTrainer.importSessionClipboard", true)
    class ClearSession : TrainerCommandAction("codeforcesTrainer.clearSession", true)
}
