plugins {
    kotlin("jvm") version "1.9.24"
    id("org.jetbrains.intellij.platform") version "2.2.1"
}

val trainerVersion = providers.gradleProperty("trainerVersion").orElse("0.4.0")
val localClionSdk = providers.gradleProperty("clionSdkPath").filter { it.isNotBlank() }
version = trainerVersion.get()
group = "local.codeforces"

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
        localPlatformArtifacts()
    }
}

dependencies {
    intellijPlatform {
        if (localClionSdk.isPresent) local(localClionSdk.get())
        else create("CL", "2024.3.2")
    }
}

intellijPlatform {
    pluginConfiguration {
        version = trainerVersion.get()
        ideaVersion {
            sinceBuild = "243"
            untilBuild = ""
        }
    }
    buildSearchableOptions = false
}

tasks {

    prepareSandbox {
        dependsOn("bundleBackend")
        from(layout.projectDirectory.dir("build/backend")) {
            into("codeforces-trainer-clion/backend")
        }
        from(layout.projectDirectory.dir("../media")) {
            into("codeforces-trainer-clion/media")
        }
        from(layout.projectDirectory.dir("runtime")) {
            into("codeforces-trainer-clion/runtime")
        }
        from(layout.projectDirectory.file("NODE-LICENSE.txt")) {
            into("codeforces-trainer-clion/runtime")
        }
    }
    named<Zip>("buildPlugin") {
        archiveFileName.set("codeforces-trainer-clion-${trainerVersion.get()}.zip")
    }
    register("bundleBackend") {
        val root = layout.projectDirectory.dir("..")
        outputs.dir(layout.buildDirectory.dir("backend"))
        outputs.dir(layout.projectDirectory.dir("runtime"))
        doFirst {
            val script = root.file("clion/scripts/build-backend.mjs").asFile
            val process = ProcessBuilder("node", script.absolutePath, "--production")
                .directory(root.asFile)
                .inheritIO()
                .start()
            check(process.waitFor() == 0) { "CLion backend build failed" }
        }
    }
}

kotlin {
    jvmToolchain(21)
}
