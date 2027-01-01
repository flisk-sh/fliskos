# brew tap flisk-sh/fliskos https://github.com/flisk-sh/fliskos
# brew trust flisk-sh/fliskos
# brew install --cask fliskos
cask "fliskos" do
  version :latest
  sha256 :no_check

  url "https://github.com/flisk-sh/fliskos/releases/latest/download/FliskOS-macOS.dmg"
  name "FliskOS"
  desc "FliskOS for the Mac"
  homepage "https://github.com/flisk-sh/fliskos"

  app "FliskOS.app"

  # We pay Apple no signing fee: without this the Mac stops the app at its first opening.
  postflight do
    system_command "/usr/bin/xattr", args: ["-dr", "com.apple.quarantine", "#{appdir}/FliskOS.app"], sudo: false
  end
end
