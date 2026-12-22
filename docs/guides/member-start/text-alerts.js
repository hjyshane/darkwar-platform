// The phone alerts card's words, per language (cards-alerts.js). [[Key]] is the
// dashboard's own label from labels.js. Most of the card is the site's own
// text (PushIntro.tsx), so only what the site does not say is written here.
// The menu name in `icon` is Chrome's own on Android. Any browser works, on an
// iPhone too (owner, 2026-12-22: Edge), so no step names one as required.
window.GUIDE_TEXT_ALERTS = {
  en: {
    iphone: 'Home Screen first. Alerts only work from that icon.',
    android: 'Alerts work right away. The icon is optional.',
    open: 'Open the site in your browser, sign in and tap [[Get alerts on this device]].',
    icon: 'Want an icon too? Open the browser menu (⋮ in Chrome), then Add to Home screen.',
    where:
      'The button is on the card shown after you sign in. Closed it? [[My account]] › [[Manage account]]. There you can also [[Send a test]] and choose which alerts you get.',
    browser:
      'Safari, Chrome, Edge and other browsers all work. If a link opened inside another app, open it in your browser first.',
    who: 'Your character must be linked to your account and in our alliance. Turn alerts on separately on each phone or PC. iPhone needs iOS 16.4 or later.',
    miss: 'The site only sees what it is watching on the map, so an alert can be missed. Keep your shield up on the kill day.',
  },
  de: {
    iphone: 'Zuerst auf den Home-Bildschirm. Alarme kommen nur über dieses Symbol.',
    android: 'Alarme gehen sofort. Das Symbol ist freiwillig.',
    open: 'Öffne die Website im Browser, melde dich an und tippe auf [[Get alerts on this device]].',
    icon: 'Auch ein Symbol? Öffne das Browser-Menü (in Chrome ⋮), dann Zum Startbildschirm hinzufügen.',
    where:
      'Der Knopf steht auf der Karte nach der Anmeldung. Schon geschlossen? [[My account]] › [[Manage account]]. Dort gibt es auch [[Send a test]] und die Auswahl, welche Alarme du bekommst.',
    browser:
      'Safari, Chrome, Edge und andere Browser gehen alle. Hat sich ein Link in einer anderen App geöffnet, öffne ihn zuerst im Browser.',
    who: 'Dein Charakter muss mit deinem Konto verknüpft und in unserer Allianz sein. Schalte Alarme auf jedem Handy oder PC einzeln ein. Das iPhone braucht iOS 16.4 oder neuer.',
    miss: 'Die Website sieht nur, was sie auf der Karte gerade beobachtet; ein Alarm kann also ausbleiben. Halte am Kill-Tag deinen Schild oben.',
  },
  es: {
    iphone: 'Primero, a la pantalla de inicio. Las alertas solo funcionan desde ese icono.',
    android: 'Las alertas funcionan enseguida. El icono es opcional.',
    open: 'Abre el sitio en tu navegador, inicia sesión y toca [[Get alerts on this device]].',
    icon: '¿Quieres también un icono? Abre el menú del navegador (⋮ en Chrome) y luego Añadir a pantalla de inicio.',
    where:
      'El botón está en la tarjeta que sale al iniciar sesión. ¿La cerraste? [[My account]] › [[Manage account]]. Ahí también puedes [[Send a test]] y elegir qué alertas recibes.',
    browser:
      'Sirven Safari, Chrome, Edge y otros navegadores. Si un enlace se abrió dentro de otra app, ábrelo primero en tu navegador.',
    who: 'Tu personaje debe estar vinculado a tu cuenta y en nuestra alianza. Activa las alertas por separado en cada teléfono o PC. El iPhone necesita iOS 16.4 o posterior.',
    miss: 'El sitio solo ve lo que está observando en el mapa, así que alguna alerta puede faltar. Mantén tu escudo activo en el Kill Day.',
  },
  fr: {
    iphone: 'D’abord l’écran d’accueil. Les alertes ne marchent que depuis cette icône.',
    android: 'Les alertes marchent tout de suite. L’icône est facultative.',
    open: 'Ouvrez le site dans votre navigateur, connectez-vous et touchez [[Get alerts on this device]].',
    icon: 'Une icône en plus ? Ouvrez le menu du navigateur (⋮ dans Chrome), puis Ajouter à l’écran d’accueil.',
    where:
      'Le bouton est sur la carte affichée après la connexion. Déjà fermée ? [[My account]] › [[Manage account]]. Vous y trouverez aussi [[Send a test]] et le choix des alertes à recevoir.',
    browser:
      'Safari, Chrome, Edge et les autres navigateurs conviennent. Si un lien s’est ouvert dans une autre app, ouvrez-le d’abord dans votre navigateur.',
    who: 'Votre personnage doit être relié à votre compte et dans notre alliance. Activez les alertes séparément sur chaque téléphone ou PC. L’iPhone doit avoir iOS 16.4 ou plus récent.',
    miss: 'Le site ne voit que ce qu’il observe sur la carte : une alerte peut donc manquer. Gardez votre bouclier actif pendant le Kill Day.',
  },
  it: {
    iphone: 'Prima la schermata Home. Gli avvisi funzionano solo da quell’icona.',
    android: 'Gli avvisi funzionano subito. L’icona è facoltativa.',
    open: 'Apri il sito nel browser, accedi e tocca [[Get alerts on this device]].',
    icon: 'Vuoi anche un’icona? Apri il menu del browser (⋮ in Chrome), poi Aggiungi a schermata Home.',
    where:
      'Il pulsante è sulla scheda che appare dopo l’accesso. L’hai chiusa? [[My account]] › [[Manage account]]. Lì trovi anche [[Send a test]] e la scelta degli avvisi da ricevere.',
    browser:
      'Vanno bene Safari, Chrome, Edge e altri browser. Se un link si è aperto dentro un’altra app, aprilo prima nel browser.',
    who: 'Il tuo personaggio deve essere collegato al tuo account e nella nostra alleanza. Attiva gli avvisi separatamente su ogni telefono o PC. L’iPhone richiede iOS 16.4 o successivo.',
    miss: 'Il sito vede solo ciò che sta osservando sulla mappa, quindi un avviso può mancare. Tieni attivo lo scudo nel Kill Day.',
  },
  ko: {
    iphone: '홈 화면 추가가 먼저예요. 알림은 그 아이콘으로 열어야만 켤 수 있어요.',
    android: '알림은 바로 켤 수 있어요. 아이콘은 선택이에요.',
    open: '브라우저에서 사이트를 열고 로그인한 뒤 [[Get alerts on this device]]를 누르세요.',
    icon: '아이콘도 만들려면 브라우저 메뉴(Chrome은 ⋮)를 열고 홈 화면에 추가를 누르세요.',
    where:
      '버튼은 로그인하면 뜨는 안내 카드에 있어요. 이미 닫았다면 [[My account]] › [[Manage account]]로 가세요. [[Send a test]]와 받을 알림 고르기도 거기 있어요.',
    browser:
      'Safari, Chrome, Edge 등 어떤 브라우저든 괜찮아요. 링크가 다른 앱 안에서 열렸다면 브라우저로 다시 여세요.',
    who: '캐릭터가 내 계정에 연결돼 있고 우리 연맹 소속이어야 해요. 폰과 PC는 기기마다 따로 켜세요. 아이폰은 iOS 16.4 이상이 필요해요.',
    miss: '사이트는 지도에서 지켜보고 있는 것만 알 수 있어서 알림이 빠질 수 있어요. 킬데이에는 쉴드를 꼭 유지하세요.',
  },
  tr: {
    iphone: 'Önce Ana Ekran. Uyarılar yalnızca o simgeden açınca çalışır.',
    android: 'Uyarılar hemen çalışır. Simge isteğe bağlı.',
    open: 'Siteyi tarayıcında aç, giriş yap ve [[Get alerts on this device]] düğmesine dokun.',
    icon: 'Simge de ister misin? Tarayıcı menüsünü aç (Chrome’da ⋮), sonra Ana ekrana ekle’ye dokun.',
    where:
      'Düğme, giriş yapınca çıkan kartta. Kapattın mı? [[My account]] › [[Manage account]]. [[Send a test]] ve hangi uyarıları alacağının seçimi de orada.',
    browser:
      'Safari, Chrome, Edge ve diğer tarayıcılar olur. Bağlantı başka bir uygulamanın içinde açıldıysa önce tarayıcında aç.',
    who: 'Karakterin hesabına bağlı ve ittifakımızda olmalı. Uyarıları her telefonda ve bilgisayarda ayrı ayrı aç. iPhone için iOS 16.4 veya üstü gerekir.',
    miss: 'Site yalnızca haritada izlediği yeri görür, bu yüzden bir uyarı kaçabilir. Kill Day’de kalkanını açık tut.',
  },
  vi: {
    iphone: 'Thêm vào màn hình chính trước. Cảnh báo chỉ chạy từ biểu tượng đó.',
    android: 'Cảnh báo dùng được ngay. Biểu tượng là tùy chọn.',
    open: 'Mở trang web trong trình duyệt, đăng nhập rồi chạm [[Get alerts on this device]].',
    icon: 'Muốn có cả biểu tượng? Mở menu trình duyệt (⋮ trong Chrome), rồi Thêm vào màn hình chính.',
    where:
      'Nút nằm trên thẻ hiện ra sau khi đăng nhập. Lỡ đóng rồi? [[My account]] › [[Manage account]]. Ở đó cũng có [[Send a test]] và phần chọn cảnh báo muốn nhận.',
    browser:
      'Safari, Chrome, Edge và các trình duyệt khác đều được. Nếu liên kết mở bên trong ứng dụng khác, hãy mở lại bằng trình duyệt.',
    who: 'Nhân vật phải được liên kết với tài khoản của bạn và ở trong liên minh của chúng ta. Bật cảnh báo riêng trên từng điện thoại hoặc PC. iPhone cần iOS 16.4 trở lên.',
    miss: 'Trang web chỉ thấy những gì nó đang theo dõi trên bản đồ, nên có thể sót cảnh báo. Hãy giữ khiên vào Kill Day.',
  },
  zh: {
    iphone: '先添加到主屏幕。只有从该图标打开才能收到提醒。',
    android: '提醒可以直接开启。图标可选。',
    open: '在浏览器中打开网站并登录，点 [[Get alerts on this device]]。',
    icon: '还想要图标？打开浏览器菜单（Chrome 中为 ⋮），再点“添加到主屏幕”。',
    where:
      '按钮在登录后出现的卡片上。已经关掉了？前往 [[My account]] › [[Manage account]]。那里还可以 [[Send a test]]，并选择要接收哪些提醒。',
    browser: 'Safari、Chrome、Edge 等浏览器都可以。如果链接在其他应用内打开，请先改用浏览器打开。',
    who: '角色必须已关联到你的账号，并且在我们联盟中。每台手机或电脑需要分别开启。iPhone 需要 iOS 16.4 或更高版本。',
    miss: '网站只能看到它正在观察的地图区域，所以提醒可能会漏掉。击杀日请务必保持护盾。',
  },
};
