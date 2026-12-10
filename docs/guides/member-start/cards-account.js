// The account set: link a character, the Gift Center key, the store daily
// rewards. guide.html?set=account&card=N (the default set).

/** Avatar › Settings › Scan QR Code › camera, in the game's colours. */
function gamePath(withAvatar, withCamera = true) {
  const avatar = `<div class="g g-avatar"><div class="face hl">${ICON.person}${tap}</div><span class="corner"></span></div>${ICON.arrow}`;
  return `${withAvatar ? avatar : ''}
    <div class="g g-panel">
      <div class="g-head">${ICON.gear} ${esc(T.game.settings)}</div>
      <div class="g-bar"></div>
      <div class="g-row hl">${ICON.qr} ${esc(T.game.scan)}${tap}</div>
      <div class="g-bar" style="margin-top:.4rem;width:70%"></div>
    </div>
    ${withCamera ? `${ICON.arrow}<div class="g g-cam">${fakeQr(78, 7)}</div>` : ''}`;
}

const scanWarning = () =>
  callout(
    'warn',
    ICON.warn,
    esc(
      label(
        'Only scan a login QR shown on this site or on the official store: whoever shows it gets a store login for that character.',
      ),
    ),
  );

function linkCard() {
  const c = T.c1;
  const qr = `<div class="screen">
      <div class="s-check small"><span class="box"></span>${esc(label('Account from the VN store (the Dark War: Survival VN app)'))}</div>
      <div style="margin-top:.6rem"><span class="s-btn ghost hl">${esc(label('Show the login QR'))}${tap}</span></div>
    </div>
    ${ICON.arrow}
    <div class="screen qr-box">${fakeQr(118, 42)}
      <div class="qr-meta"><b>${esc(fill('Expires in {time}', { time: '4:59' }))}</b><br />${esc(label('Waiting for Dark War to log in…'))}</div>
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), signinMock(), prose(c.s1note)),
      step(2, 'site', prose(c.s2), qr),
      step(3, 'game', prose(c.s3), gamePath(true), prose(c.s3alt)),
      step(4, 'result', prose(c.s4)),
    ],
    foot: [scanWarning(), callout('plain', ICON.info, prose(c.foot))],
    next: T.c2.title,
  };
}

function giftKeyCard() {
  const c = T.c2;
  const keyRow = `<div class="keyrow">${esc(T.sample)} <span class="ok">${ICON.check} ${esc(label('key saved'))}</span></div>`;
  const link = `<span class="s-btn ghost hl">${esc(label('Link with the game'))}${tap}</span>${ICON.arrow}${gamePath(false, false)}`;
  const linked = `<div class="notice ok grow">${ICON.okCircle}<span>${esc(fill('Linked {name}. Gift codes sent for you will use this login.', { name: T.sample }))}</span></div>`;
  const expired = `<div class="notice warn" style="flex:1">${ICON.warn}<span class="grow">${esc(label('Gift Center key expired'))}</span><span class="s-btn hl">${esc(label('Link again'))}${tap}</span></div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), accountPath('Gift Center key', keyRow), prose(c.s1note)),
      step(2, 'site', prose(c.s2), link),
      step(3, 'result', prose(c.s3), linked),
      step(4, 'site', prose(c.s4), expired),
    ],
    foot: [scanWarning()],
    next: T.c3.title,
  };
}

function dailyCard() {
  const c = T.c3;
  const tickMe = `<div class="screen grow">
      <div class="s-check hl" style="display:inline-flex">${tick}<b>${esc(T.sample)}</b>${tap}</div>
      <div class="s-check indent" style="opacity:.45">${untick}${esc(label('Also claim'))}</div>
    </div>`;
  const tickClaim = `<div class="screen grow">
      <div class="s-check">${tick}<b>${esc(T.sample)}</b></div>
      <div class="s-check indent hl" style="display:inline-flex">${tick}${esc(label('Also claim'))}${tap}</div>
    </div>`;
  const rewards = `<div class="rewards">
      <div class="reward">${ICON.calendar}${esc(c.l1)}</div>
      <div class="reward">${ICON.tasks}${esc(c.l2)}</div>
      <div class="reward">${ICON.gift}${esc(c.l3)}</div>
      <div class="reward">${ICON.coins}${esc(c.l4)}</div>
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), accountPath('Store daily rewards', '')),
      step(2, 'site', prose(c.s2), tickMe),
      step(3, 'site', prose(c.s3), tickClaim),
      `<section class="step result"><div class="num">${ICON.check.replace('<svg', '<svg width="30" height="30"')}</div><div><p class="say">${esc(c.list)}</p>${rewards}</div></section>`,
    ],
    foot: [callout('safe', ICON.shield, esc(c.safe)), callout('plain', ICON.clock, esc(c.when))],
    next: null,
  };
}

GUIDE_SETS.account = [linkCard, giftKeyCard, dailyCard];
