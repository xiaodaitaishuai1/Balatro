# 小丑牌 Android 离线版

应用包名为 `com.local.balatro`，支持 Android 7.0 及以上版本。设备需要可用的 Android System WebView，建议使用较新版本。首次触摸后启用声音。游戏以横屏全屏显示，系统返回键对应游戏的 Esc 键。

## 1.5 恢复 1.3 动效

恢复 1.3 的选牌抬升、发牌、出牌、计分和购买动画，保留限帧和温控。使用原签名，可直接覆盖安装 1.4。继续 1.4 的选牌存档时会清空上一手的临时分数标签，保留实际累计得分和手牌。

## 1.3 发热与刷新率

- Android 版将操作和动画限制在每秒 30 帧以内，沿用游戏原有的计时和速度设置。菜单、选牌、选盲注、商店和结算等界面稳定且约 1.5 秒没有输入时，降到约 10 帧。触摸会唤醒下一帧。切后台时暂停循环并提交待写入的存档。
- Android 10 及以上使用系统热状态回调。系统报告轻度、中度、重度及以上热压力时，活动帧率上限依次为 24、20、15，恢复正常后回到 30。设备不提供热状态时使用默认上限。应用不采集或上传温度。
- 主画布使用约 80 万像素的上限，保留触摸坐标和布局。高分屏上细节会稍软。WebGL2 牌桌采用随场景变色的渐变，省去每帧全屏旋涡计算。保留卡牌、出牌、计分和购买动画。Canvas2D 首次启动时先初始化教程数据。
- 使用与旧版相同的包名、签名和存档位置。直接覆盖安装，避免卸载或清除应用数据。

## 1.2 长局性能与存档

- 结算面板销毁时回收提现按钮，盲注结束时释放粒子。清理销毁对象的控制器和事件引用，批量移除界面时按原顺序一次整理对象列表。
- 合并同一帧的写入，关键对局快照优先提交。非关键设置和统计可以延迟至场景稳定时写入，最长约 2 秒。沿用原来的存档格式。

## 1.1 动效和声音

- 首次安装或从 1.0 升级时自动将屏幕震动调到 0，并打开减少动态效果。可在游戏设置中重新调整。不会覆盖之后手动设置的值。
- 音乐淡出到静音时暂停对应音轨，需要时再同步到正在播放的音轨。

## 打包

保留 `android/` 和 `web/` 两个同级目录。用 Android Studio 打开 `android/`，选择 JDK 17，安装 Android SDK 36。在该目录下用 PowerShell 运行以下命令。

```powershell
.\gradlew.bat :app:assembleDebug :app:lintDebug
```

生成的安装包位于 `app/build/outputs/apk/debug/app-debug.apk`。首次构建可能需要下载 Gradle 和 Android 依赖。本机已缓存依赖时可加 `--offline`。安装后游戏运行全程无需网络。

## 资源与存档

- 构建任务从 `../web/` 同步运行时脚本和 OGG 音频。Lua、字体、图片、着色器使用已有的 JS 资源包。修改原始 Lua 文件后，需要同步更新实际加载的 `web/assets/lua_bundle.js`。
- Android 入口为 `app/src/main/assets/index.html`。WebViewAssetLoader 将固定的 HTTPS 地址映射到 APK 内部资源，不启动服务器。应用没有 INTERNET 权限，禁止访问网络、外部文件、网页跳转和云备份。
- 对局和设置保存在应用私有的 WebView 本地存储中。点“开始游戏”后选“继续”恢复最近一次存档。更新时请保持包名、签名和本地地址不变。卸载或清除应用数据会删除存档。
- 支持 WebGL2 的设备使用游戏的卡牌着色器。Canvas2D 兼容模式会跳过开场动画，简化背景和特效。

## 验收步骤

1. 在全新模拟器开启飞行模式，安装 APK 并首次启动，确认进入主菜单且没有网页工具栏。切换简体中文。
2. 进入小盲注，点选手牌、弃牌、出牌、结算。进入商店购买小丑牌，记下余额。
3. 按返回键打开游戏菜单。切后台再回来，确认界面恢复，音频暂停后可继续播放。
4. 等待购买动画结束，强行停止应用并冷启动。通过“继续”进入商店，核对已购卡和余额。
5. 用 Android SDK 的 `aapt dump permissions` 检查 APK 不包含 `android.permission.INTERNET`，用 `apksigner verify` 检查签名。

已安装 Python Playwright 和 Chrome 时，在 android 目录执行以下离线资源回归测试。脚本从 APK 读取资源，在本地浏览器中验证 WebGL2 手牌和 Canvas2D 商店场景，不修改设备存档。

```powershell
python tests/motion.py app/build/outputs/apk/debug/app-debug.apk gameplay
python tests/motion.py app/build/outputs/apk/debug/app-debug.apk stage2 --canvas
python tests/power.py ../dist/Balatro-Offline-1.3-release.apk
python tests/power.py ../dist/Balatro-Offline-1.3-release.apk --canvas
python tests/rounds.py ../dist/Balatro-Offline-1.3-release.apk --rounds 30 --live
python tests/rounds.py ../dist/Balatro-Offline-1.3-release.apk --rounds 30 --live --canvas
python tests/rounds.py ../dist/Balatro-Offline-1.3-release.apk --rounds 2 --shop
python tests/restore.py ../dist/Balatro-Offline-1.1-release.apk ../dist/Balatro-Offline-1.3-release.apk
```

长局测试固定为小盲注和三张出牌，降低过关条件，使用验证场景的四倍游戏速度。每轮比较相同的四段操作，取每轮单帧执行时间的中位数，再比较第 2 到 11 轮与最后 10 轮的中位数。`--live` 使用 APK 的帧调度和实际时钟，省略时由测试程序直接调用游戏循环、每步推进 50 毫秒。两者都使用桌面 Chrome 的缩小测试画布。`power.py` 单独还原高分屏画布并模拟系统热状态。以上测试不能替代目标手机的功耗和温度实测。

调试版供本地测试使用。原作素材版权及分发说明见仓库根目录的 README。
