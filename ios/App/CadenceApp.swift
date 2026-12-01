import SwiftUI
import UserNotifications

/// 节律 iPhone 版：网页（和 Mac、安卓同一份）+ 原生液态玻璃导航层 + 系统本地提醒。
/// 提醒在保存时就交给 iPhone 系统按时间排好（Engine 和 Mac 版共用），App 关着、断网也照样准时弹出，不需要服务器。
@main
struct CadenceApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        WindowGroup {
            RootView(c: WebController.shared, m: WebController.shared.nav)
                .onOpenURL { url in // cadence://open?hash=today
                    let hash = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "hash" }?.value ?? ""
                    WebController.shared.open(hash: hash.isEmpty || hash.hasPrefix("#") ? hash : "#" + hash)
                }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ app: UIApplication, didFinishLaunchingWithOptions opts: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        Task { @MainActor in Engine.shared.start() }
        return true
    }

    /// App 开着时也弹出横幅
    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// 点通知：打开对应的页面（每日提醒打开「今日」）
    func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let hash = r.notification.request.content.userInfo["hash"] as? String ?? ""
        await MainActor.run { WebController.shared.open(hash: hash) }
    }
}

/// 网页铺满全屏；导航层是 Mac 版共用的原生液态玻璃，浮在网页上面。
/// 网页的面板从底部弹出时（新建事件、设置表单），菜单栏和加号先让开
struct RootView: View {
    let c: WebController
    @ObservedObject var m: NavModel
    @ObservedObject var cam = NativeCamModel.shared

    var body: some View {
        ZStack(alignment: .bottom) {
            WebView(controller: c).ignoresSafeArea()
                // 启动：软件从屏幕里面浮上来（原生做缩放，不受网页这时候忙不忙的影响）
                .scaleEffect(m.bootGo || !m.booting ? 1 : 0.9)
                .animation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.6).delay(0.08), value: m.bootGo)
            if m.booting { BootCover(go: m.bootGo) }
            GlassLayer(m: m).ignoresSafeArea() // 网页里的玻璃控件：系统液态玻璃
                .opacity(m.bootHide ? 0 : 1)   // 启动动画播完再出来（它画在网页上面）
            if m.dock != nil {
                // 新底栏：左时钟胶囊 · 中分页点 · 右 logo 扇形菜单（位置和网页 styles.css 一致）
                GeometryReader { g in
                    GlassDock(m: m, safeBottom: g.safeAreaInsets.bottom)
                        .frame(width: g.size.width, height: g.size.height + g.safeAreaInsets.bottom, alignment: .bottom)
                        .frame(maxHeight: .infinity, alignment: .top)
                }
                .ignoresSafeArea(.keyboard)
                .opacity(m.bootHide ? 0 : 1)
            }   // 网页还没发来底栏状态（刚打开、预加载时）什么都不画：旧的玻璃菜单栏和蓝色加号已经不用了
            // 批量添加的「再加一个」：系统液态玻璃，画在网页按钮的位置上（网页坐标 = 屏幕坐标）
            ZStack {
                if let r = m.addRow {
                    GlassAddButton(m: m).position(x: r.midX, y: r.midY)
                        .transition(.scale(scale: 0.7).combined(with: .opacity))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea()
            GlassMenu(m: m).ignoresSafeArea().allowsHitTesting(m.menu != nil)
            GlassDrawer(m: m).allowsHitTesting(m.drawerOpen)
            if cam.req != nil { NativeCamView(m: cam).transition(.opacity).zIndex(10) }   // 纪念相机（原生全屏）
        }
        .background(Color(uiColor: WebController.appBg))
    }
}

/// 启动动画（2026-11-30 用户定的）：接着启动画面（Info.plist 的 UILaunchScreen：AppBg 底色 + BootLogo）在同一位置画同一颗 logo，
/// 网页第一帧画好后，logo 像沉进水里：往屏幕里缩、像隔着水面一样晃着变形、越沉越糊越暗越偏冷、最后看不见；
/// 盖板跟着淡掉，下面的软件从里面浮上来（RootView 里 WebView 的 scaleEffect）。全是原生图形层，网页忙也不掉帧
struct BootCover: View {
    let go: Bool
    var body: some View {
        ZStack {
            Color(uiColor: WebController.appBg)
                .opacity(go ? 0 : 1)
                .animation(.timingCurve(0.45, 0, 0.25, 1, duration: 0.42).delay(0.12), value: go)
            Color.black.opacity(go ? 0 : 0.18)   // 软件浮上来之前压着的一层暗影（在盖板下面）
                .animation(.timingCurve(0.45, 0, 0.25, 1, duration: 0.55).delay(0.12), value: go)
                .zIndex(-1)
            Image("BootLogo").resizable().frame(width: 96, height: 96)
                .modifier(Sink(t: go ? 1 : 0))
                .animation(.timingCurve(0.3, 0, 0.25, 1, duration: 0.62), value: go)
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }

    /// t：0 = 在水面上，1 = 沉到看不见
    private struct Sink: ViewModifier, Animatable {
        var t: Double
        var animatableData: Double { get { t } set { t = newValue } }
        func body(content: Content) -> some View {
            let s = 1 - 0.42 * t                                   // 往屏幕里退
            let w = sin(t * .pi * 2.6) * (1 - t) * 0.07            // 隔着水面看：横竖交替地晃，越深越平
            let deep = min(1, t * 1.2)
            content
                .scaleEffect(x: s * (1 + w), y: s * (1 - w))
                .rotationEffect(.degrees(sin(t * .pi * 1.8) * 3 * (1 - t)))
                .colorMultiply(Color(red: 1 - 0.45 * deep, green: 1 - 0.25 * deep, blue: 1 - 0.05 * deep))   // 越深越暗、偏蓝
                .blur(radius: 7 * t * t)
                .opacity(1 - pow(t, 1.6))
        }
    }
}
