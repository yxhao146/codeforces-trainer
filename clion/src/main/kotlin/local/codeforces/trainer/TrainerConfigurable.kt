package local.codeforces.trainer

import com.google.gson.Gson
import com.intellij.openapi.options.Configurable
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.FormBuilder
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JSpinner
import javax.swing.SpinnerNumberModel

class TrainerConfigurable : Configurable {
    private val handle = JBTextField()
    private val language = JComboBox(arrayOf("54", "89", "61", "73", "65", "87"))
    private val defaultRating = JSpinner(SpinnerNumberModel(1200, 800, 3500, 50))
    private val submissionLimit = JSpinner(SpinnerNumberModel(1000, 100, 10000, 100))
    private val lowerOffset = JSpinner(SpinnerNumberModel(-100, -3500, 3500, 50))
    private val upperOffset = JSpinner(SpinnerNumberModel(300, -3500, 3500, 50))
    private val aiEnabled = JBCheckBox("生成训练计划时使用 DeepSeek 白名单重排")
    private val orderedTags = JBCheckBox("题目标签顺序表示主辅优先级")
    private val halfLifeDays = JSpinner(SpinnerNumberModel(180, 0, 3650, 30))
    private val timeoutMs = JSpinner(SpinnerNumberModel(5000, 500, 60000, 500))
    private val cppCommand = JBTextField()
    private val pythonCommand = JBTextField()
    private val pypyCommand = JBTextField()
    private val javacCommand = JBTextField()
    private val javaCommand = JBTextField()
    private val translationTarget = JBTextField()
    private val deepSeekModel = JComboBox(arrayOf("deepseek-flash", "deepseek-v4-pro"))
    private val upcomingContestCount = JSpinner(SpinnerNumberModel(12, 1, 50, 1))
    private val proxy = JBTextField()
    private var loaded: Map<String, Any?> = emptyMap()
    private var panel: JPanel? = null

    override fun getDisplayName(): String = "Codeforces Trainer"

    override fun createComponent(): JComponent {
        val component = FormBuilder.createFormBuilder()
            .addComponent(JBLabel("账号与推荐")).addSeparator()
            .addLabeledComponent("Codeforces Handle", handle)
            .addLabeledComponent("提交语言 ID（54=C++17，89=C++20，61=C++11，73=Python，65=PyPy，87=Java）", language)
            .addLabeledComponent("默认 Rating", defaultRating)
            .addLabeledComponent("最近提交分析数量", submissionLimit)
            .addLabeledComponent("推荐 Rating 下限偏移", lowerOffset)
            .addLabeledComponent("推荐 Rating 上限偏移", upperOffset)
            .addComponent(aiEnabled)
            .addComponent(orderedTags)
            .addLabeledComponent("能力证据半衰期（天，0 关闭）", halfLifeDays)
            .addComponent(JBLabel("翻译与比赛")).addSeparator()
            .addLabeledComponent("翻译目标语言", translationTarget)
            .addLabeledComponent("DeepSeek 模型", deepSeekModel)
            .addLabeledComponent("近期比赛显示数量", upcomingContestCount)
            .addComponent(JBLabel("本地样例运行")).addSeparator()
            .addLabeledComponent("单样例超时（毫秒）", timeoutMs)
            .addLabeledComponent("C++ 编译器", cppCommand)
            .addLabeledComponent("Python 3", pythonCommand)
            .addLabeledComponent("PyPy 3", pypyCommand)
            .addLabeledComponent("Java 编译器", javacCommand)
            .addLabeledComponent("Java 运行时", javaCommand)
            .addComponent(JBLabel("网络")).addSeparator()
            .addLabeledComponent("HTTP/HTTPS 代理（可留空）", proxy)
            .addComponentFillVertically(JPanel(), 0)
            .panel
        panel = component
        reset()
        return component
    }

    override fun isModified(): Boolean = currentValues() != loaded

    override fun apply() {
        val values = currentValues()
        TrainerBackendService.getInstance().nodeRequest(
            "/config", "POST", Gson().toJson(mapOf("values" to values))
        )
        loaded = values
    }

    override fun reset() {
        val result = TrainerBackendService.getInstance().nodeRequest("/config")
        val values: Map<String, Any?> = result.getAsJsonObject("values").entrySet().associate { it.key to it.value.asJsonPrimitive.let { primitive ->
            when {
                primitive.isBoolean -> primitive.asBoolean
                primitive.isNumber -> primitive.asNumber
                else -> primitive.asString
            }
        } }
        loaded = values
        handle.text = string(values, "codeforcesTrainer.handle")
        language.selectedItem = string(values, "codeforcesTrainer.language", "54")
        defaultRating.value = number(values, "codeforcesTrainer.defaultRating", 1200)
        submissionLimit.value = number(values, "codeforcesTrainer.submissionLimit", 1000)
        lowerOffset.value = number(values, "codeforcesTrainer.recommendation.ratingLowerOffset", -100)
        upperOffset.value = number(values, "codeforcesTrainer.recommendation.ratingUpperOffset", 300)
        aiEnabled.isSelected = values["codeforcesTrainer.recommendation.llmEnabled"] == true
        orderedTags.isSelected = values["codeforcesTrainer.rating.orderedTagPriority"] == true
        halfLifeDays.value = number(values, "codeforcesTrainer.rating.halfLifeDays", 180)
        timeoutMs.value = number(values, "codeforcesTrainer.runner.timeoutMs", 5000)
        cppCommand.text = string(values, "codeforcesTrainer.runner.cppCommand", "g++")
        pythonCommand.text = string(values, "codeforcesTrainer.runner.pythonCommand", "python")
        pypyCommand.text = string(values, "codeforcesTrainer.runner.pypyCommand", "pypy3")
        javacCommand.text = string(values, "codeforcesTrainer.runner.javacCommand", "javac")
        javaCommand.text = string(values, "codeforcesTrainer.runner.javaCommand", "java")
        translationTarget.text = string(values, "codeforcesTrainer.translation.target", "zh-CN")
        deepSeekModel.selectedItem = string(values, "codeforcesTrainer.translation.deepSeekModel", "deepseek-flash")
        upcomingContestCount.value = number(values, "codeforcesTrainer.upcomingContestCount", 12)
        proxy.text = string(values, "codeforcesTrainer.network.proxy")
        loaded = currentValues()
    }

    override fun disposeUIResources() {
        panel = null
    }

    private fun currentValues(): Map<String, Any?> = mapOf(
        "codeforcesTrainer.handle" to handle.text.trim(),
        "codeforcesTrainer.language" to language.selectedItem.toString(),
        "codeforcesTrainer.defaultRating" to defaultRating.value,
        "codeforcesTrainer.submissionLimit" to submissionLimit.value,
        "codeforcesTrainer.recommendation.ratingLowerOffset" to lowerOffset.value,
        "codeforcesTrainer.recommendation.ratingUpperOffset" to upperOffset.value,
        "codeforcesTrainer.recommendation.llmEnabled" to aiEnabled.isSelected,
        "codeforcesTrainer.rating.orderedTagPriority" to orderedTags.isSelected,
        "codeforcesTrainer.rating.halfLifeDays" to halfLifeDays.value,
        "codeforcesTrainer.runner.timeoutMs" to timeoutMs.value,
        "codeforcesTrainer.runner.cppCommand" to cppCommand.text.trim(),
        "codeforcesTrainer.runner.pythonCommand" to pythonCommand.text.trim(),
        "codeforcesTrainer.runner.pypyCommand" to pypyCommand.text.trim(),
        "codeforcesTrainer.runner.javacCommand" to javacCommand.text.trim(),
        "codeforcesTrainer.runner.javaCommand" to javaCommand.text.trim(),
        "codeforcesTrainer.translation.target" to translationTarget.text.trim(),
        "codeforcesTrainer.translation.deepSeekModel" to deepSeekModel.selectedItem.toString(),
        "codeforcesTrainer.upcomingContestCount" to upcomingContestCount.value,
        "codeforcesTrainer.network.proxy" to proxy.text.trim()
    )

    private fun string(values: Map<String, Any?>, key: String, default: String = "") = values[key]?.toString() ?: default
    private fun number(values: Map<String, Any?>, key: String, default: Int) = (values[key] as? Number)?.toInt() ?: default
}
