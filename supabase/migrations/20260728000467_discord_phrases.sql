-- 0467: Discord messages in eight more languages - the words
--
-- The owner's decision (2026-12-31): English posts as it does now, and each
-- other language gets ONE Discord channel that every member alert also goes to,
-- with the built-in wording translated. What officers write is posted as they
-- wrote it, except that an alarm board may carry its message once per language.
--
-- This file holds the words and puts them together. 0468 makes the copies.
--
--   * internal.discord_phrases: one row per phrase and language. No plural
--     forms: a count reads "×2".
--   * internal.discord_translate(row, language): the same outbox row in another
--     language, built from the row's `vars`. It RAISES when a value it needs is
--     missing; the caller then posts the English text (0468).
--
-- A value that carries English of ours ("Nobody changed rank.", "unlit
-- lantern", "… and 3 more") is translated where the sender's own format puts
-- it: the whole value, a whole line, or its end. Text a player or an officer
-- wrote is never searched, so nobody's name changes.
--
-- Event names (Black Gold, Frankie, Capital Clash) stay the game's English, as
-- on the site (lib/i18n/core.ts).

-- ----------------------------------------------------------------- columns

create function internal.discord_languages()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['ko', 'fr', 'tr', 'it', 'es', 'de', 'zh', 'vi'] $$;

comment on function internal.discord_languages() is
  'The languages a Discord channel can have besides English (0467): the site''s '
  'other eight, in its order (lib/i18n/core.ts).';

-- The messages a language channel gets. Officer alerts (claims, sign-ups, the
-- expired-key list) name people waiting for something, and the collector and
-- database alerts are about our own machines: neither is for members.
create function internal.discord_language_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['rank_period', 'departures', 'treasure_spots', 'member_attacked',
               'shield_alert', 'gift_key_expired', 'schedule_reminder', 'notices', 'guides']
$$;

alter table public.notification_channels
  add column language text,
  add constraint notification_channels_language
    check (language in ('ko', 'fr', 'tr', 'it', 'es', 'de', 'zh', 'vi'));

comment on column public.notification_channels.language is
  'Set on a language channel (0467): every member alert of the alliance is also '
  'posted here in this language. Null is an ordinary channel, in English.';

alter table public.notification_outbox
  add column language text,
  add constraint notification_outbox_language
    check (language in ('ko', 'fr', 'tr', 'it', 'es', 'de', 'zh', 'vi'));

comment on column public.notification_outbox.language is
  'The language of a copy made for a language channel (0467). Null is the '
  'message itself, in English.';

alter table public.schedule_categories
  add column message_translations jsonb,
  add constraint schedule_categories_message_translations check (
    message_translations is null
    or (jsonb_typeof(message_translations) = 'object'
        and message_translations - array['ko', 'fr', 'tr', 'it', 'es', 'de', 'zh', 'vi']
            = '{}'::jsonb
        and not jsonb_path_exists(message_translations, '$.* ? (@.type() != "string")')));

comment on column public.schedule_categories.message_translations is
  'message_template in other languages, {"ko": "…"} (0467). A language that is '
  'absent or blank posts message_template as it is.';

-- ----------------------------------------------------------------- phrases

create table internal.discord_phrases (
  phrase text not null,
  language text not null
    check (language in ('ko', 'fr', 'tr', 'it', 'es', 'de', 'zh', 'vi')),
  body text not null check (btrim(body) <> ''),
  primary key (phrase, language)
);
revoke all on internal.discord_phrases from public, anon, authenticated;
alter table internal.discord_phrases enable row level security;

comment on table internal.discord_phrases is
  'The built-in Discord wording in each language (0467). The English lives with '
  'each sender. {placeholders} are filled by internal.discord_fill.';

insert into internal.discord_phrases (phrase, language, body)
select v.phrase, l.language, l.body
from (values
  -- rank_period
  ('rank_title',
   '랭크 기간 결과', 'Résultats de la période de classement', 'Sıralama dönemi sonuçları',
   'Risultati del periodo di classifica', 'Resultados del periodo de rango',
   'Ergebnis der Rangperiode', '排名周期结果', 'Kết quả kỳ xếp hạng'),
  ('rank_version',
   '점수 기준 v{version}', 'barème v{version}', 'puanlama v{version}',
   'punteggio v{version}', 'puntuación v{version}',
   'Wertung v{version}', '评分规则 v{version}', 'cách tính điểm v{version}'),
  ('rank_ungraded',
   '등급 없음: {count}', 'Sans rang : {count}', 'Derecesiz: {count}',
   'Senza grado: {count}', 'Sin rango: {count}',
   'Ohne Rang: {count}', '未评级：{count}', 'Chưa xếp hạng: {count}'),
  ('rank_changes',
   '랭크 변경', 'Changements de rang', 'Rütbe değişiklikleri',
   'Cambi di grado', 'Cambios de rango',
   'Rangänderungen', '等级变动', 'Thay đổi hạng'),
  ('rank_no_changes',
   '랭크가 바뀐 멤버가 없어요.', 'Aucun changement de rang.', 'Rütbesi değişen yok.',
   'Nessun cambio di grado.', 'Nadie cambió de rango.',
   'Kein Rang hat sich geändert.', '没有成员的等级变动。', 'Không ai thay đổi hạng.'),
  ('rank_no_tiers',
   '매겨진 등급 없음', 'aucun rang attribué', 'verilen derece yok',
   'nessun grado assegnato', 'ningún rango asignado',
   'keine Ränge vergeben', '尚未评定等级', 'chưa xếp hạng ai'),
  ('and_more',
   '… 외 {count}명', '… et {count} de plus', '… ve {count} kişi daha',
   '… e altri {count}', '… y {count} más',
   '… und {count} weitere', '…另有 {count} 人', '… và {count} người nữa'),

  -- departures
  ('left_title',
   '연맹 탈퇴', 'Un membre a quitté l''alliance', 'Bir üye ittifaktan ayrıldı',
   'Un membro ha lasciato l''alleanza', 'Un miembro dejó la alianza',
   'Mitglied hat die Allianz verlassen', '有成员退出联盟', 'Có thành viên rời liên minh'),
  ('left_body',
   '**{name}** 님이 연맹 명단에 더 이상 없어요.',
   '**{name}** ne figure plus dans l''effectif de l''alliance.',
   '**{name}** artık ittifak kadrosunda değil.',
   '**{name}** non è più nell''organico dell''alleanza.',
   '**{name}** ya no está en la plantilla de la alianza.',
   '**{name}** steht nicht mehr in der Mitgliederliste der Allianz.',
   '**{name}** 已不在联盟名单中。',
   '**{name}** không còn trong danh sách thành viên liên minh.'),
  ('left_seen',
   '{alliance}에서 마지막으로 확인: {last_seen}', 'Vu pour la dernière fois dans {alliance} : {last_seen}',
   '{alliance} içinde son görülme: {last_seen}', 'Visto l''ultima volta in {alliance}: {last_seen}',
   'Visto por última vez en {alliance}: {last_seen}', 'Zuletzt in {alliance} gesehen: {last_seen}',
   '最后一次出现在 {alliance}：{last_seen}', 'Lần cuối thấy trong {alliance}: {last_seen}'),
  ('left_power',
   '당시 전투력: {power}', 'Puissance à ce moment : {power}', 'O sıradaki güç: {power}',
   'Potenza in quel momento: {power}', 'Poder en ese momento: {power}',
   'Macht zu diesem Zeitpunkt: {power}', '当时战力：{power}', 'Sức mạnh lúc đó: {power}'),

  -- treasure_spots
  ('treasure_title',
   '대형 보물 위치 · #{server} · {count}', 'Grands emplacements de trésor · #{server} · {count}',
   'Large Treasure Spot · #{server} · {count}', 'Large Treasure Spot · #{server} · {count}',
   'Large Treasure Spots · #{server} · {count}', 'Große Schatzorte · #{server} · {count}',
   '大型宝藏点 · #{server} · {count}', 'Large Treasure Spot · #{server} · {count}'),
  ('treasure_intro',
   '대형 보물이 아직 숨어 있는 랜턴과 이미 열린 위치예요. 빛을 가진 부대가 랜턴 근처에 가면 드러나고, 탐사는 정찰병이 해요.',
   'Les lanternes qui cachent encore un grand emplacement de trésor, et ceux déjà ouverts. Des troupes porteuses de lumière près d''une lanterne le révèlent ; les éclaireurs l''explorent.',
   'Hâlâ bir Large Treasure Spot gizleyen fenerler ve zaten açık olanlar. Işık taşıyan birlikler fenere yaklaşınca ortaya çıkar; noktayı keşif birlikleri araştırır.',
   'Le lanterne che nascondono ancora un Large Treasure Spot e quelli già aperti. Le truppe che portano la luce vicino a una lanterna lo rivelano; gli esploratori lo esplorano.',
   'Los faroles que aún ocultan un Large Treasure Spot y los que ya están abiertos. Las tropas que llevan luz cerca de un farol lo revelan; los exploradores lo exploran.',
   'Laternen, die noch einen großen Schatzort verbergen, und bereits offene Orte. Lichttragende Truppen in der Nähe einer Laterne decken ihn auf; Späher erkunden ihn.',
   '仍藏有大型宝藏点的灯笼，以及已经开放的宝藏点。携带光源的部队靠近灯笼即可使其显现，由侦察兵进行探索。',
   'Các đèn lồng còn giấu Large Treasure Spot và các điểm đã mở. Quân mang ánh sáng đến gần đèn lồng sẽ làm lộ điểm đó; trinh sát khám phá nó.'),
  ('spot_unlit',
   '꺼진 랜턴', 'lanterne éteinte', 'yanmamış fener', 'lanterna spenta', 'farol apagado',
   'nicht entzündete Laterne', '未点亮的灯笼', 'đèn lồng chưa thắp'),
  ('spot_being_lit',
   '점화 중', 'en cours d''allumage', 'yakılıyor', 'in accensione', 'encendiéndose',
   'wird entzündet', '点燃中', 'đang được thắp'),
  ('spot_open',
   '열림 · {count}명 탐사 중', 'ouvert · {count} en exploration', 'açık · {count} keşfediyor',
   'aperto · {count} in esplorazione', 'abierto · {count} explorando',
   'offen · {count} erkunden', '开放 · {count} 人探索中', 'mở · {count} đang khám phá'),
  ('spot_left',
   '{time} 남음', 'reste {time}', '{time} kaldı', 'restano {time}', 'quedan {time}',
   'noch {time}', '剩余 {time}', 'còn {time}'),
  ('spot_last_minute',
   '1분 미만 남음', 'reste moins d''une minute', 'bir dakikadan az kaldı',
   'resta meno di un minuto', 'queda menos de un minuto',
   'weniger als eine Minute übrig', '剩余不到一分钟', 'còn chưa đầy một phút'),

  -- member_attacked
  ('attack_title',
   '공격받는 중: {name}', 'Attaque en cours : {name}', 'Saldırı altında: {name}',
   'Sotto attacco: {name}', 'Bajo ataque: {name}',
   'Unter Angriff: {name}', '正在被攻击：{name}', 'Đang bị tấn công: {name}'),
  ('rally_title',
   '집결 접근: {name}', 'Rassemblement en approche : {name}', 'Toplanma geliyor: {name}',
   'Raduno in arrivo: {name}', 'Rally en camino: {name}',
   'Rally im Anmarsch: {name}', '集结来袭：{name}', 'Có tập kết đang đến: {name}'),
  ('attack_hits',
   '{name}: 공격 ×{count}, 마지막 {last}', '{name} : attaques ×{count}, la dernière {last}',
   '{name}: saldırı ×{count}, sonuncusu {last}', '{name}: attacchi ×{count}, ultimo {last}',
   '{name}: ataques ×{count}, el último {last}', '{name}: Angriffe ×{count}, zuletzt {last}',
   '{name}：被攻击 ×{count}，最近一次 {last}', '{name}: bị tấn công ×{count}, gần nhất {last}'),
  ('attack_rallies',
   '{name} 대상 집결 ×{count}', 'Rassemblements contre {name} ×{count}',
   '{name} hedefli toplanma ×{count}', 'Raduni contro {name} ×{count}',
   'Rallies contra {name} ×{count}', 'Rallys gegen {name} ×{count}',
   '针对 {name} 的集结 ×{count}', 'Tập kết nhắm vào {name} ×{count}'),
  ('rally_by',
   '첫 집결장: {by}', 'premier lancé par {by}', 'ilkini başlatan: {by}',
   'primo lanciato da {by}', 'primero de {by}',
   'erster von {by}', '首个发起者：{by}', 'người mở đầu tiên: {by}'),
  ('rally_at',
   '출발 {at}', 'départ {at}', 'hareket {at}', 'partenza {at}', 'sale {at}',
   'Aufbruch {at}', '出发 {at}', 'xuất phát {at}'),
  ('rally_gathering',
   '모이는 중', 'en cours de rassemblement', 'toplanıyor', 'in formazione', 'reuniéndose',
   'sammelt sich', '集结中', 'đang tập hợp'),
  ('attack_scouts',
   '정찰 ×{count}', 'Reconnaissances ×{count}', 'Keşif ×{count}', 'Ricognizioni ×{count}',
   'Reconocimientos ×{count}', 'Ausgespäht ×{count}', '被侦察 ×{count}', 'Bị trinh sát ×{count}'),
  ('attack_by',
   '공격자: {by}', 'Par : {by}', 'Saldıran: {by}', 'Da: {by}', 'Por: {by}',
   'Von: {by}', '攻击者：{by}', 'Bởi: {by}'),
  ('attackers_more',
   '{list} 외 {count}명', '{list} et {count} de plus', '{list} ve {count} kişi daha',
   '{list} e altri {count}', '{list} y {count} más',
   '{list} und {count} weitere', '{list} 及另外 {count} 人', '{list} và {count} người nữa'),
  ('base_at',
   '기지: {coords}', 'Base : {coords}', 'Üs: {coords}', 'Base: {coords}', 'Base: {coords}',
   'Basis: {coords}', '基地：{coords}', 'Căn cứ: {coords}'),

  -- shield_alert
  ('shield_title',
   '쉴드 꺼짐: {name}', 'Bouclier tombé : {name}', 'Kalkan düştü: {name}',
   'Scudo caduto: {name}', 'Escudo caído: {name}',
   'Schild weg: {name}', '护盾已消失：{name}', 'Khiên đã mất: {name}'),
  ('shield_body',
   '킬데이에 {name} 님의 기지가 쉴드 없이 보였어요({seen}).',
   'La base de {name} a été vue sans son bouclier {seen}, pendant le Kill Day.',
   '{name} üssü kill day sırasında kalkansız görüldü ({seen}).',
   'La base di {name} è stata vista senza lo scudo {seen}, durante il kill day.',
   'La base de {name} se vio sin su escudo {seen}, durante el kill day.',
   'Die Basis von {name} wurde am Kill Day ohne ihren Schild gesehen ({seen}).',
   '击杀日期间，{name} 的基地被看到没有护盾（{seen}）。',
   'Căn cứ của {name} được thấy không có khiên trong Kill Day ({seen}).'),
  ('shield_ignore',
   '직접 공격해서 쉴드가 풀린 거라면 무시해도 돼요.',
   'Si vous l''avez fait tomber en attaquant, ignorez ce message.',
   'Saldırarak kendin düşürdüysen bunu dikkate alma.',
   'Se l''hai tolto tu attaccando, ignora questo messaggio.',
   'Si lo quitaste tú al atacar, ignora este mensaje.',
   'Falls du ihn durch einen eigenen Angriff verloren hast, ignoriere das.',
   '如果是你主动攻击导致护盾消失，请忽略此消息。',
   'Nếu bạn tự làm mất khiên do tấn công, hãy bỏ qua tin này.'),
  ('shield_status_down',
   '꺼짐', 'tombé', 'düştü', 'caduto', 'caído', 'weg', '已消失', 'đã mất'),

  -- gift_key_expired
  ('gift_title',
   'Gift Center 키 만료: {name}', 'Clé Gift Center expirée : {name}',
   'Gift Center anahtarının süresi doldu: {name}', 'Chiave Gift Center scaduta: {name}',
   'Clave de Gift Center caducada: {name}', 'Gift-Center-Schlüssel abgelaufen: {name}',
   'Gift Center 密钥已过期：{name}', 'Khóa Gift Center đã hết hạn: {name}'),
  ('gift_body',
   '{name} 님의 Gift Center 키가 만료돼서({expired}) 이 캐릭터의 선물 코드가 기다리고 있어요.',
   'La clé Gift Center de {name} ne fonctionne plus ({expired}) : les codes cadeaux de ce personnage sont en attente.',
   '{name} karakterinin Gift Center anahtarı artık çalışmıyor ({expired}); bu karakterin hediye kodları bekliyor.',
   'La chiave Gift Center di {name} non funziona più ({expired}): i codici regalo di questo personaggio sono in attesa.',
   'La clave de Gift Center de {name} dejó de funcionar ({expired}); los códigos de regalo de este personaje están en espera.',
   'Der Gift-Center-Schlüssel von {name} funktioniert nicht mehr ({expired}). Die Geschenkcodes für diesen Charakter warten.',
   '{name} 的 Gift Center 密钥已失效（{expired}），该角色的礼包码正在等待领取。',
   'Khóa Gift Center của {name} không còn hoạt động ({expired}), nên mã quà của nhân vật này đang chờ.'),
  ('gift_link',
   '[다시 연결하기]({link}): 그 페이지의 QR을 게임에서 스캔하세요(Settings › Scan). 연결되면 아직 유효한 코드는 자동으로 받아요.',
   '[Reliez-la à nouveau]({link}) : affichez-y le QR et scannez-le dans le jeu (Settings › Scan). Les codes encore valides partent tout seuls une fois la clé reliée.',
   '[Yeniden bağla]({link}): oradaki QR kodunu göster ve oyunda tara (Settings › Scan). Bağlanınca hâlâ geçerli olan kodlar kendiliğinden gönderilir.',
   '[Collegala di nuovo]({link}): mostra lì il QR e scansionalo nel gioco (Settings › Scan). I codici ancora validi partono da soli una volta collegata.',
   '[Vincúlala de nuevo]({link}): muestra allí el QR y escanéalo en el juego (Settings › Scan). Los códigos aún válidos se envían solos una vez vinculada.',
   '[Neu verknüpfen]({link}): Zeige dort den QR-Code an und scanne ihn im Spiel (Settings › Scan). Noch gültige Codes werden danach automatisch eingelöst.',
   '[重新关联]({link})：在该页面显示二维码，并在游戏中扫描（Settings › Scan）。关联后，仍然有效的礼包码会自动发放。',
   '[Liên kết lại]({link}): mở mã QR ở đó và quét trong trò chơi (Settings › Scan). Các mã còn hiệu lực sẽ tự động được gửi sau khi liên kết.'),

  -- schedule_reminder
  ('alarm_starts',
   '시작: {at} ({in})', 'Début : {at} ({in})', 'Başlangıç: {at} ({in})',
   'Inizio: {at} ({in})', 'Empieza: {at} ({in})',
   'Beginn: {at} ({in})', '开始：{at}（{in}）', 'Bắt đầu: {at} ({in})'),
  ('alarm_opens',
   '열림: {at} ({in})', 'Ouverture : {at} ({in})', 'Açılış: {at} ({in})',
   'Apertura: {at} ({in})', 'Abre: {at} ({in})',
   'Öffnet: {at} ({in})', '开放：{at}（{in}）', 'Mở: {at} ({in})'),
  ('alarm_open',
   '지금 열려 있어요', 'Ouvert maintenant', 'Şu anda açık', 'Aperto ora', 'Abierto ahora',
   'Jetzt geöffnet', '现已开放', 'Đang mở'),
  ('alarm_open_closes',
   '지금 열려 있어요. 마감: {end} ({end_in})', 'Ouvert maintenant, fermeture : {end} ({end_in})',
   'Şu anda açık, kapanış: {end} ({end_in})', 'Aperto ora, chiusura: {end} ({end_in})',
   'Abierto ahora, cierra: {end} ({end_in})', 'Jetzt geöffnet, schließt: {end} ({end_in})',
   '现已开放，截止：{end}（{end_in}）', 'Đang mở, đóng: {end} ({end_in})'),
  ('alarm_closes',
   '마감: {end} ({end_in})', 'Fermeture : {end} ({end_in})', 'Kapanış: {end} ({end_in})',
   'Chiusura: {end} ({end_in})', 'Cierra: {end} ({end_in})',
   'Schließt: {end} ({end_in})', '截止：{end}（{end_in}）', 'Đóng: {end} ({end_in})'),
  ('alarm_moved',
   '**시간 변경: {title}** → {at} ({in})', '**Horaire modifié : {title}** → {at} ({in})',
   '**Saat değişti: {title}** → {at} ({in})', '**Orario cambiato: {title}** → {at} ({in})',
   '**Cambio de hora: {title}** → {at} ({in})', '**Zeit geändert: {title}** → {at} ({in})',
   '**时间变更：{title}** → {at}（{in}）', '**Đổi giờ: {title}** → {at} ({in})'),
  ('alarm_moved_window',
   '**시간 변경: {title}** → {at} ~ {end}', '**Horaire modifié : {title}** → {at} – {end}',
   '**Saat değişti: {title}** → {at} – {end}', '**Orario cambiato: {title}** → {at} – {end}',
   '**Cambio de hora: {title}** → {at} – {end}', '**Zeit geändert: {title}** → {at} – {end}',
   '**时间变更：{title}** → {at} – {end}', '**Đổi giờ: {title}** → {at} – {end}'),
  ('alarm_unlinked',
   'Discord 미연결: {names}', 'Sans Discord lié : {names}', 'Discord bağlı değil: {names}',
   'Senza Discord collegato: {names}', 'Sin Discord vinculado: {names}',
   'Kein Discord verknüpft: {names}', '未关联 Discord：{names}', 'Chưa liên kết Discord: {names}'),
  ('alarm_also',
   '같은 팀: {names}', 'Aussi dans l''équipe : {names}', 'Takımdaki diğerleri: {names}',
   'Anche nella squadra: {names}', 'También en el equipo: {names}',
   'Auch im Team: {names}', '队伍中还有：{names}', 'Cũng trong đội: {names}'),

  -- the titles the game's own entries get (0325, 0344, 0420, 0421)
  ('title_signup',
   'Black Gold 시간 선택', 'Black Gold : choix de l''horaire', 'Black Gold saat seçimi',
   'Black Gold: scelta dell''orario', 'Black Gold: elección de hora',
   'Black Gold: Zeitauswahl', 'Black Gold 时间选择', 'Black Gold: chọn giờ'),
  ('title_roster',
   'Black Gold 명단 선정', 'Black Gold : choix de l''effectif', 'Black Gold kadro seçimi',
   'Black Gold: scelta della formazione', 'Black Gold: elección de la plantilla',
   'Black Gold: Aufstellung wählen', 'Black Gold 名单选择', 'Black Gold: chọn đội hình'),
  ('title_team',
   'Black Gold, {team}팀', 'Black Gold, équipe {team}', 'Black Gold, {team} takımı',
   'Black Gold, squadra {team}', 'Black Gold, equipo {team}',
   'Black Gold, Team {team}', 'Black Gold，{team} 队', 'Black Gold, đội {team}'),
  ('title_alliance_war',
   '연맹전', 'Guerre d''alliance', 'İttifak savaşı', 'Guerra di alleanza',
   'Guerra de alianzas', 'Allianzkrieg', '联盟战', 'Chiến tranh liên minh'),
  ('title_city',
   '도시 공격', 'Attaque de ville', 'Şehir saldırısı', 'Attacco alla città',
   'Ataque a la ciudad', 'Stadtangriff', '攻城', 'Tấn công thành phố'),
  ('title_city_at',
   '도시 공격: Lv {level} ({x}, {y})', 'Attaque de ville : niv. {level} ({x}, {y})',
   'Şehir saldırısı: Sv. {level} ({x}, {y})', 'Attacco alla città: Lv {level} ({x}, {y})',
   'Ataque a la ciudad: Nv. {level} ({x}, {y})', 'Stadtangriff: Lv. {level} ({x}, {y})',
   '攻城：Lv {level} ({x}, {y})', 'Tấn công thành phố: Cấp {level} ({x}, {y})'),

  -- notices and guides: the lines round the officer's text
  ('notice_head',
   '공지', 'Annonce', 'Duyuru', 'Avviso', 'Aviso', 'Hinweis', '公告', 'Thông báo'),
  ('post_pictures',
   '사진 {count}장. 나머지는 대시보드에 있어요.', '{count} images : les autres sont sur le tableau de bord.',
   '{count} resim. Diğerleri panoda.', '{count} immagini: le altre sono sulla dashboard.',
   '{count} imágenes: las demás están en el panel.', '{count} Bilder. Die übrigen sind im Dashboard.',
   '共 {count} 张图片，其余请在网站查看。', '{count} hình. Các hình còn lại ở trên trang web.'),
  ('post_link',
   '대시보드에서 보기', 'Lire sur le tableau de bord', 'Panoda oku', 'Leggi sulla dashboard',
   'Leer en el panel', 'Im Dashboard lesen', '在网站上阅读', 'Đọc trên trang web')
) as v (phrase, ko, fr, tr, it, es, de, zh, vi)
cross join lateral (values
  ('ko', v.ko), ('fr', v.fr), ('tr', v.tr), ('it', v.it),
  ('es', v.es), ('de', v.de), ('zh', v.zh), ('vi', v.vi)
) as l (language, body);

create function internal.discord_phrase(
  p_phrase text, p_language text, p_vars jsonb default '{}'::jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_body text;
  v_missing text;
begin
  select p.body into v_body from internal.discord_phrases p
   where p.phrase = p_phrase and p.language = p_language;
  if v_body is null then
    raise exception 'no Discord phrase % in %', p_phrase, p_language;
  end if;
  select k[1] into v_missing from regexp_matches(v_body, '\{([a-z_]+)\}', 'g') k
   where not p_vars ? k[1] limit 1;
  if v_missing is not null then
    raise exception 'the Discord phrase % needs a value for {%}', p_phrase, v_missing;
  end if;
  return internal.discord_fill(v_body, p_vars);
end;
$$;

-- ------------------------------------------------------------------ pieces

-- Which line internal.alarm_line (0323) writes, by name. Same tests in the same
-- order; 467_discord_phrases_test.sql holds the two together.
create function internal.alarm_line_key(
  p_kind text, p_anchor text, p_minutes int, p_send_at timestamptz,
  p_starts timestamptz, p_ends timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_kind, 'point') = 'point' and p_anchor = 'start' then 'alarm_starts'
    when p_send_at is not null and p_send_at < p_starts then 'alarm_opens'
    when p_send_at is null and p_anchor = 'start' and p_minutes > 0 then 'alarm_opens'
    when p_send_at is null and p_anchor = 'start' then
      case when p_ends is null then 'alarm_open' else 'alarm_open_closes' end
    when p_ends is null then 'alarm_open'
    else 'alarm_closes'
  end
$$;

-- A title the database wrote itself, from start to end; anything else, an
-- officer's rename included, comes back as it is.
create function internal.discord_translate_title(p_title text, p_language text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  m text[];
begin
  if p_title = 'Black Gold time selection' then
    return internal.discord_phrase('title_signup', p_language);
  elsif p_title = 'Black Gold roster selection' then
    return internal.discord_phrase('title_roster', p_language);
  elsif p_title = 'Alliance war' then
    return internal.discord_phrase('title_alliance_war', p_language);
  elsif p_title = 'City attack' then
    return internal.discord_phrase('title_city', p_language);
  end if;
  m := regexp_match(p_title, '^Black Gold, team ([A-Z0-9]+)$');
  if m is not null then
    return internal.discord_phrase('title_team', p_language, jsonb_build_object('team', m[1]));
  end if;
  m := regexp_match(p_title, '^City attack: Lv (\d+) \((\d+), (\d+)\)$');
  if m is not null then
    return internal.discord_phrase('title_city_at', p_language,
      jsonb_build_object('level', m[1], 'x', m[2], 'y', m[3]));
  end if;
  return p_title;
end;
$$;

-- compose.treasure_message's lines: coordinate, state, time left.
create function internal.discord_translate_spots(p_spots text, p_language text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_line text;
  v_out text[] := '{}';
  v_state text;
  v_left text;
  m text[];
begin
  foreach v_line in array string_to_array(p_spots, chr(10)) loop
    m := regexp_match(v_line,
      '^(`#\d+\[X:-?\d+ Y:-?\d+\]`) · (unlit lantern|being lit|open · (\d+) exploring)'
      || '(?: · (?:(under a minute)|((?:\d+h )?\d+m)) left)?$');
    if m is null then
      v_out := v_out || v_line;
      continue;
    end if;
    v_state := case m[2]
      when 'unlit lantern' then internal.discord_phrase('spot_unlit', p_language)
      when 'being lit' then internal.discord_phrase('spot_being_lit', p_language)
      else internal.discord_phrase('spot_open', p_language, jsonb_build_object('count', m[3]))
    end;
    v_left := case
      when m[4] is not null then internal.discord_phrase('spot_last_minute', p_language)
      when m[5] is not null then
        internal.discord_phrase('spot_left', p_language, jsonb_build_object('time', m[5]))
    end;
    v_out := v_out || concat_ws(' · ', m[1], v_state, v_left);
  end loop;
  return array_to_string(v_out, chr(10));
end;
$$;

-- A notice or a guide: the officer's text, with the lines compose.py puts
-- before and after it in the other language.
create function internal.discord_translate_post(p_event text, p_body text, p_language text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  c_tail constant text :=
    '(\n\n_(\d+) pictures — the rest are on the dashboard\._)?'
    || '(\n\n\[Read it on the dashboard\]\((https?://[^)\s]+)\))?$';
  c_head constant text := '_Notice_' || chr(10) || chr(10);
  m text[] := regexp_match(p_body, c_tail);
  v_head text := '';
  v_text text := left(p_body, regexp_instr(p_body, c_tail) - 1);
  v_tail text := '';
  v_over int;
begin
  if p_event = 'notices' and starts_with(v_text, c_head) then
    v_text := substr(v_text, length(c_head) + 1);
    v_head := '_' || internal.discord_phrase('notice_head', p_language) || '_'
              || chr(10) || chr(10);
  end if;
  if m[2] is not null then
    v_tail := v_tail || chr(10) || chr(10) || '_'
      || internal.discord_phrase('post_pictures', p_language, jsonb_build_object('count', m[2]))
      || '_';
  end if;
  if m[4] is not null then
    v_tail := v_tail || chr(10) || chr(10) || '['
      || internal.discord_phrase('post_link', p_language) || '](' || m[4] || ')';
  end if;
  -- compose.notice_message cuts the text so its last line, the link, survives
  -- Discord's 4,096. A longer word here would push it over again. A guide is
  -- cut by dw-notify after the board's markup is off, as in English.
  if p_event = 'notices' then
    v_over := length(v_head) + length(v_text) + length(v_tail) - 4096;
    if v_over > 0 then
      v_text := left(v_text, greatest(length(v_text) - v_over - 1, 0)) || '…';
    end if;
  end if;
  return v_head || v_text || v_tail;
end;
$$;

-- --------------------------------------------------------------- the message

create function internal.discord_translate(o public.notification_outbox, p_language text)
returns public.notification_outbox
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb := coalesce(o.vars, '{}'::jsonb);
  v_message text;
  v_own boolean;
  m text[];
begin
  o.language := p_language;

  if o.event in ('notices', 'guides') then
    o.body := internal.discord_translate_post(o.event, o.body, p_language);
    return o;
  end if;
  if o.vars is null then
    raise exception 'a % message with no values cannot be translated', o.event;
  end if;

  case o.event
  when 'rank_period' then
    if v ->> 'tiers' = 'no tiers assigned' then
      v := v || jsonb_build_object('tiers', internal.discord_phrase('rank_no_tiers', p_language));
    end if;
    if v ->> 'changes' = 'Nobody changed rank.' then
      -- A first period has nothing to compare with, and both senders leave the
      -- sentence out of their own text then.
      v_message := case
        when position('Nobody changed rank.' in o.body) > 0
          or position('**Up** nobody' in o.body) > 0
          then internal.discord_phrase('rank_no_changes', p_language) end;
      v := v || jsonb_build_object('changes', internal.discord_phrase('rank_no_changes', p_language));
    else
      m := regexp_match(v ->> 'changes', '^(.*\n)… and (\d+) more$');
      if m is not null then
        v := v || jsonb_build_object('changes', m[1]
          || internal.discord_phrase('and_more', p_language, jsonb_build_object('count', m[2])));
      end if;
      v_message := '**' || internal.discord_phrase('rank_changes', p_language) || '**'
                   || chr(10) || (v ->> 'changes');
    end if;
    o.title := internal.discord_phrase('rank_title', p_language);
    o.body := concat_ws(chr(10) || chr(10),
      '**' || (v ->> 'period') || '**  ·  ' || internal.discord_phrase('rank_version', p_language, v),
      concat_ws(chr(10), v ->> 'tiers',
        -- Absent from a dw-notify older than this file.
        case when coalesce(v ->> 'ungraded', '') not in ('', '0') then
          internal.discord_phrase('rank_ungraded', p_language,
                                  jsonb_build_object('count', v ->> 'ungraded')) end),
      v_message);

  when 'departures' then
    o.title := internal.discord_phrase('left_title', p_language);
    o.body := internal.discord_phrase('left_body', p_language, v)
      || chr(10) || chr(10) || internal.discord_phrase('left_seen', p_language, v)
      || case when coalesce(v ->> 'power', '') = '' then ''
              else chr(10) || internal.discord_phrase('left_power', p_language, v) end;

  when 'treasure_spots' then
    v := v || jsonb_build_object('spots', internal.discord_translate_spots(v ->> 'spots', p_language));
    o.title := internal.discord_phrase('treasure_title', p_language, v);
    o.body := '_' || internal.discord_phrase('treasure_intro', p_language) || '_'
      || chr(10) || chr(10) || (v ->> 'spots');

  when 'member_attacked' then
    -- "A, B, C and 2 more": written only after three names (0397).
    m := regexp_match(v ->> 'attackers', '^(.*, .*, .*) and (\d+) more$');
    if m is not null then
      v := v || jsonb_build_object('attackers', internal.discord_phrase(
        'attackers_more', p_language, jsonb_build_object('list', m[1], 'count', m[2])));
    end if;
    o.title := internal.discord_phrase(
      case when (v ->> 'rallies')::int > 0 then 'rally_title' else 'attack_title' end,
      p_language, v);
    o.body := concat_ws(chr(10),
      case when (v ->> 'attacks')::int > 0 then
        internal.discord_phrase('attack_hits', p_language, jsonb_build_object(
          'name', v ->> 'name', 'count', v ->> 'attacks', 'last', v ->> 'last_attack')) end,
      case when (v ->> 'rallies')::int > 0 then
        concat_ws(' · ',
          internal.discord_phrase('attack_rallies', p_language, jsonb_build_object(
            'name', v ->> 'name', 'count', v ->> 'rallies')),
          case when coalesce(v ->> 'rally_by', '') <> '' then
            internal.discord_phrase('rally_by', p_language,
                                    jsonb_build_object('by', v ->> 'rally_by')) end,
          case when coalesce(v ->> 'rally_at', '') <> '' then
            internal.discord_phrase('rally_at', p_language,
                                    jsonb_build_object('at', v ->> 'rally_at'))
          else internal.discord_phrase('rally_gathering', p_language) end) end,
      case when (v ->> 'scouts')::int > 0 then
        internal.discord_phrase('attack_scouts', p_language,
                                jsonb_build_object('count', v ->> 'scouts')) end,
      case when coalesce(v ->> 'attackers', '') <> '' then
        internal.discord_phrase('attack_by', p_language,
                                jsonb_build_object('by', v ->> 'attackers')) end,
      case when coalesce(v ->> 'coords', '') <> '' then
        internal.discord_phrase('base_at', p_language, v) end);

  when 'shield_alert' then
    if v ->> 'status' is distinct from 'down' then
      raise exception 'no translation for a shield alert that says %', v ->> 'status';
    end if;
    v := v || jsonb_build_object('status', internal.discord_phrase('shield_status_down', p_language));
    o.title := internal.discord_phrase('shield_title', p_language, v);
    o.body := concat_ws(chr(10),
      internal.discord_phrase('shield_body', p_language, v),
      case when coalesce(v ->> 'coords', '') <> '' then
        internal.discord_phrase('base_at', p_language, v) end,
      internal.discord_phrase('shield_ignore', p_language));

  when 'gift_key_expired' then
    o.title := internal.discord_phrase('gift_title', p_language, v);
    o.body := internal.discord_phrase('gift_body', p_language, v)
      || chr(10) || internal.discord_phrase('gift_link', p_language, v);

  when 'schedule_reminder' then
    o.title := internal.discord_translate_title(o.title, p_language);
    if v ->> 'line' in ('alarm_moved', 'alarm_moved_window') then
      o.body := internal.discord_phrase(v ->> 'line', p_language,
                                        v || jsonb_build_object('title', o.title));
    else
      v_own := coalesce(v ->> 'own', '') <> '';
      v_message := v ->> 'message';
      if not v_own then
        -- The board's message in this language, with this entry's times.
        select coalesce(internal.alarm_render(
                          nullif(btrim(c.message_translations ->> p_language), ''),
                          e.starts_at, e.ends_at), v_message)
          into v_message
          from public.schedule_events e
          join public.schedule_categories c
            on c.category = e.category and c.alliance_id is not distinct from e.alliance_id
         where e.schedule_event_id = o.schedule_event_id;
        -- No such entry or board: the sender's own.
        if not found then
          v_message := v ->> 'message';
        end if;
        v := v || jsonb_build_object('message', v_message);
      end if;
      o.body := internal.alarm_description(v_message,
        concat_ws(chr(10),
          internal.discord_phrase(v ->> 'line', p_language, v),
          case when coalesce(v ->> 'unlinked', '') <> '' then
            internal.discord_phrase('alarm_unlinked', p_language,
                                    jsonb_build_object('names', v ->> 'unlinked')) end,
          case when coalesce(v ->> 'also', '') <> '' then
            internal.discord_phrase('alarm_also', p_language,
                                    jsonb_build_object('names', v ->> 'also')) end));
    end if;
  else
    raise exception 'no translation for %', o.event;
  end case;

  -- concat drops a missing value without a word; a message with nothing in it
  -- must not replace the English one.
  if coalesce(btrim(o.title), '') = '' or coalesce(btrim(o.body), '') = '' then
    raise exception 'the % message came out empty in %', o.event, p_language;
  end if;
  o.vars := v;
  return o;
end;
$$;

comment on function internal.discord_translate(public.notification_outbox, text) is
  'An outbox row in another language (0467): title, body and vars, built from the '
  'row''s vars. Raises when it cannot; the caller posts the English then.';

revoke execute on function internal.discord_languages() from public, anon, authenticated;
revoke execute on function internal.discord_language_events() from public, anon, authenticated;
revoke execute on function internal.discord_phrase(text, text, jsonb) from public, anon, authenticated;
revoke execute on function internal.alarm_line_key(text, text, int, timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.discord_translate_title(text, text) from public, anon, authenticated;
revoke execute on function internal.discord_translate_spots(text, text) from public, anon, authenticated;
revoke execute on function internal.discord_translate_post(text, text, text)
  from public, anon, authenticated;
revoke execute on function internal.discord_translate(public.notification_outbox, text)
  from public, anon, authenticated;
