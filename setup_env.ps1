# Script to setup Android Development Environment
$javaPath = "C:\Program Files\Microsoft\jdk-17.0.17.10-hotspot"
$androidPath = "$env:LOCALAPPDATA\Android\Sdk"

# Set JAVA_HOME
[System.Environment]::SetEnvironmentVariable("JAVA_HOME", $javaPath, [System.EnvironmentVariableTarget]::User)
Write-Host "Set JAVA_HOME to $javaPath"

# Set ANDROID_HOME
[System.Environment]::SetEnvironmentVariable("ANDROID_HOME", $androidPath, [System.EnvironmentVariableTarget]::User)
Write-Host "Set ANDROID_HOME to $androidPath"

# Update Path
$currentPath = [System.Environment]::GetEnvironmentVariable("Path", [System.EnvironmentVariableTarget]::User)
$addPaths = "$javaPath\bin;$androidPath\platform-tools"

if ($currentPath -notlike "*$javaPath\bin*") {
    $newPath = "$addPaths;$currentPath"
    [System.Environment]::SetEnvironmentVariable("Path", $newPath, [System.EnvironmentVariableTarget]::User)
    Write-Host "Updated Path with Java and Android tools"
} else {
    Write-Host "Path already configured"
}

Write-Host "---------------------------------------------------"
Write-Host "DONE! Please RESTART your Terminal/VS Code to apply changes."
Write-Host "Then run: npx expo run:android"
