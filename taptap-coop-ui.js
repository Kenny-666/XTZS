const XTZSTapCoopUi = (() => {
  const neutral = () => ({ x:0, y:0 });
  const inviteMode = 'xtzs-duo-v6';
  const validRoomId = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/\s|[\x00-\x1f\x7f]/.test(value);
  const paths = ['sword', 'talisman', 'frost', 'thunder', 'qi'];

  function invitationRoom(options) {
    const query = options?.query;
    if (!query || typeof query !== 'object') return '';
    let extra;
    if (typeof query.extra === 'string' && query.extra.length <= 512) {
      try { extra = JSON.parse(query.extra); } catch {}
    }
    if (extra?.mode === inviteMode && validRoomId(extra.roomId) && (query.roomId == null || query.roomId === extra.roomId)) return extra.roomId;
    if (query.extra == null && validRoomId(query.roomId)) return query.roomId;
    if (typeof query.sceneParam !== 'string' || query.sceneParam.length > 512) return '';
    const scene = new URLSearchParams(query.sceneParam), roomId = scene.get('roomId');
    return scene.get('mode') === inviteMode && scene.getAll('roomId').length === 1 && validRoomId(roomId) ? roomId : '';
  }

  function mount({ tap, stage, menu, button, bridge, hasStartupLogin, canOpen, onEnter, onExit }) {
    const arena = XTZSTapCoopArena;
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.id = 'coopPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '双人玄剑宗试炼');
    panel.innerHTML = `
      <div class="coop-shell">
        <button class="coop-btn coop-back" type="button" data-role="exit">返回主页</button>
        <div class="coop-card" data-role="lobby">
          <header class="coop-head"><h2>双人试炼</h2></header>
          <div class="coop-card-body">
            <p class="coop-note">与单人玄剑宗试炼相同的地图、功法和长老挑战。功法自动施放，两人各自成长。</p>
            <label for="coopPath">起始功法</label>
            <select id="coopPath" data-role="path" aria-label="起始功法">
              <option value="sword">御剑术 · 搭配玄冰诀</option>
              <option value="talisman">火符术 · 搭配雷法</option>
              <option value="frost">玄冰诀 · 搭配御剑术</option>
              <option value="thunder">雷法 · 搭配火符术</option>
              <option value="qi">罡气诀</option>
            </select>
            <div class="coop-entry" data-role="entry">
              <button class="coop-btn coop-primary" type="button" data-role="create">创建房间</button>
              <button class="coop-btn" type="button" data-role="show-join" aria-expanded="false" aria-controls="coopJoinForm">加入房间</button>
              <div class="coop-join" id="coopJoinForm" data-role="join-form" hidden>
                <div class="coop-field-row">
                  <input id="coopInvite" data-role="invite" aria-label="房间号" placeholder="房间号" maxlength="128" autocomplete="off" spellcheck="false">
                  <button class="coop-btn" type="button" data-role="join">加入</button>
                </div>
              </div>
            </div>
            <div class="coop-room" data-role="room-line" hidden>
              <div class="coop-room-code"><label for="coopRoomCode">房间号</label>
                <div class="coop-field-row"><input id="coopRoomCode" data-role="room" readonly>
                  <button class="coop-btn" type="button" data-role="copy">复制房号</button></div>
              </div>
              <div class="coop-room-meta"><p data-role="occupancy"></p></div>
              <div class="coop-room-actions"><button class="coop-btn coop-primary" type="button" data-role="start" hidden>开始试炼</button></div>
            </div>
          </div>
        </div>
        <p class="coop-status" data-role="status" role="status"></p>
        <div class="coop-match" data-role="match" hidden><div class="coop-controls">
          <div class="coop-health" data-role="self-hp"></div><div class="coop-health" data-role="peer-hp"></div>
        </div></div>
      </div>`;
    const backdrop = menu.querySelector('.mn-bg')?.cloneNode();
    if (backdrop) { backdrop.className = 'coop-backdrop'; panel.prepend(backdrop); }
    stage.appendChild(panel);
    const get = role => panel.querySelector(`[data-role="${role}"]`);
    const status = get('status'), lobby = get('lobby'), match = get('match'), exit = get('exit');
    const invite = get('invite'), roomCode = get('room'), start = get('start'), create = get('create'), join = get('join');
    const showJoin = get('show-join'), joinForm = get('join-form'), path = get('path');
    match.hidden = true;
    path.value = 'sword';
    const entry = get('entry'), occupancy = get('occupancy');
    const inviteBadge = document.createElement('small');
    inviteBadge.textContent = '有邀请'; inviteBadge.hidden = true; button.appendChild(inviteBadge);
    let room, sender, receiver, init, lastState, opened = false, busy = false, ready = false, matchStarted = false;
    let frame, last, lastPeer, seq = 0, peerSeq = 0, remote = neutral(), peerPath = 'sword';
    let actionGeneration = 0, pendingInvite = '', commandId = 0, commandAck = 0;
    const commands = [];
    let controlSender, controlReceiver, controlKey, controlTurn = false, receiverReady = false;
    const now = () => performance.now();
    const game = () => typeof bridge === 'function' ? bridge() : bridge;
    const terminal = () => !!lastState?.outcome || ['clear', 'over', 'win'].includes(lastState?.state);

    function lobbyState() {
      entry.hidden = !!room;
      create.disabled = showJoin.disabled = invite.disabled = busy || !!room;
      path.disabled = matchStarted;
      join.disabled = create.disabled || !validRoomId(invite.value?.trim());
      get('room-line').hidden = !room;
      roomCode.value = room?.id ?? '';
      occupancy.textContent = room ? `${room.players.length}/2 人` : '';
      start.hidden = !room?.host;
      start.disabled = !room?.host || room.players.length !== 2 || !ready;
    }

    function showMatch() {
      if (matchStarted) return;
      matchStarted = true;
      panel.classList.add('coop-live');
      panel.setAttribute('aria-modal', 'false');
      lobby.hidden = true; match.hidden = false;
      if (backdrop) backdrop.hidden = true;
      menu.inert = false;
      lobbyState();
    }

    function updateStatus(state) {
      lastState = state;
      if (!state) return;
      status.textContent = state.outcome === 'won' || state.state === 'clear' || state.state === 'win' ? '试炼成功' : state.outcome === 'lost' || state.state === 'over' ? '全队倒下' : state.state === 'levelup' || state.state === 'paused' || state.paused ? '等待功法选择 / 暂停' : '玄剑宗试炼 · 功法自动施放';
      const players = state.players;
      if (Array.isArray(players) && players.length === 2) {
        const self = room?.host ? 0 : 1;
        get('self-hp').textContent = `你　气血 ${Math.ceil((players[self].player || players[self]).hp || 0)}`;
        get('peer-hp').textContent = `队友　气血 ${Math.ceil((players[1 - self].player || players[1 - self]).hp || 0)}`;
      }
    }

    function begin(config) {
      init = config;
      game().start({ ...config, self:room.host ? 0 : 1, host:room.host });
      game().setCommandSender(command => {
        if (room?.host) game().command(0, command);
        else if (commands.length < 32) commands.push({ id:++commandId, command });
      });
      showMatch();
      lastPeer = now();
    }

    function closed(message) {
      if (matchStarted) game()?.stop();
      room = sender = receiver = init = lastState = null;
      controlSender = controlReceiver = controlKey = null;
      controlTurn = receiverReady = false;
      panel.classList.remove('coop-live'); panel.setAttribute('aria-modal', 'true');
      if (backdrop) backdrop.hidden = false;
      menu.inert = opened;
      ready = matchStarted = false; commands.length = 0;
      lobby.hidden = false; match.hidden = true;
      lobbyState(); status.textContent = message;
    }

    const transport = XTZSTapMultiplayer.create({ tap, now, hasStartupLogin,
      onRoom(info) {
        room = info;
        if (!controlReceiver) controlReceiver = arena.createReceiver(data => {
          if (!matchStarted || !game().applyUpgrade(data)) return false;
          updateStatus(game().status());
          return true;
        });
        if (!receiver) receiver = arena.createReceiver(data => {
          if (!data.init || !Array.isArray(data.init.paths) || data.init.paths.length !== 2 || !data.init.paths.every(p => paths.includes(p)) || typeof data.init.seed !== 'string' || data.init.seed.length > 128 || !data.state) return false;
          if (!matchStarted) begin(data.init);
          if (game().apply(data.state) === false) return false;
          updateStatus(game().status()); return true;
        });
        if (!matchStarted) status.textContent = info.players.length === 1 ? '等待好友加入' : info.host ? '' : '等待房主开始';
        lobbyState();
      },
      onMessage(packet, from) {
        if (!room || !Number.isSafeInteger(packet.seq) || packet.seq <= 0) return;
        if (room.host && from !== room.ownerId && packet.kind === 'input') {
          if (packet.seq <= peerSeq) return;
          const data = packet.data, input = arena.readInput(data?.input);
          if (!input || !paths.includes(data.path) || !Number.isSafeInteger(data.ack) || data.ack < 0 || !Array.isArray(data.commands) || data.commands.length > 4) return;
          lastPeer = now(); peerSeq = packet.seq; remote = input; peerPath = data.path; ready = true;
          sender?.acknowledge(data.ack);
          if (matchStarted && data.ack > 0) receiverReady = true;
          if (Number.isSafeInteger(data.controlAck)) controlSender?.acknowledge(data.controlAck);
          if (matchStarted) for (const request of data.commands) {
            if (!request || request.id !== commandAck + 1 || !request.command || typeof request.command.kind !== 'string') continue;
            game().command(1, request.command); commandAck = request.id;
          }
          lobbyState();
        } else if (!room.host && from === room.ownerId && packet.kind === 'state') {
          const data = packet.data;
          if (!data || data.v !== arena.VERSION) return;
          const accepted = (data.control === true ? controlReceiver : receiver).receive(data);
          if (packet.seq <= peerSeq) return;
          const moved = matchStarted && game().applyMotion(data.motion);
          const combat = matchStarted && game().applyCombat(data.combat);
          if (!accepted && !moved && !combat) return;
          peerSeq = packet.seq; lastPeer = now();
          const ack = data.commandAck;
          if (Number.isSafeInteger(ack) && ack >= 0 && ack <= commandId) while (commands[0]?.id <= ack) commands.shift();
        }
      },
      onClosed(message) { if (!terminal()) closed(message); },
    });

    function send(kind, data) {
      if (transport.send(kind, seq + 1, data)) { seq++; return true; }
      return false;
    }
    function loop(time) {
      if (!opened) return;
      frame = requestAnimationFrame(loop);
      const dt = last == null ? 0 : (time - last) / 1000; last = time;
      if (room?.players.length !== 2) return;
      if (matchStarted && !terminal() && time - lastPeer > 4000) { void transport.close('队友长时间无响应，本局已结束。'); return; }
      try {
        if (room.host && matchStarted) {
          game().step(dt, [game().input(), time - lastPeer <= 600 ? remote : neutral()]);
          if (!transport.canSend()) return;
          const upgrade = receiverReady ? game().upgradeState() : null;
          const key = upgrade && JSON.stringify(upgrade);
          const control = controlSender && upgrade && (controlSender.pending || key !== controlKey) && !controlTurn;
          const channel = control ? controlSender : sender;
          const data = control ? { ...channel.next(() => {
            controlKey = key;
            return game().stampUpgrade(upgrade);
          }, commandAck), control:true } : channel.next(() => ({ init, state:game().snapshot() }), commandAck);
          const motion = game().motion(!receiverReady);
          const packet = { ...data, motion };
          if (receiverReady) {
            // Keep players in the motion sample and give the combat renderer the remaining bytes.
            motion.e = [];
            const budget = transport.remaining('state', seq + 1, { ...packet, combat:0 }) + 1;
            const combat = game().combat(budget);
            if (combat) {
              packet.combat = combat;
              if (!transport.fits('state', seq + 1, packet)) delete packet.combat;
            }
          } else {
            while (!transport.fits('state', seq + 1, packet) && motion.e.length) motion.e.pop();
          }
          if (send('state', packet)) {
            channel.sent();
            controlTurn = !!control;
          }
          updateStatus(game().status());
        } else if (!room.host) {
          const input = matchStarted ? game().input() : neutral();
          if (matchStarted) game().visualStep(dt, input);
          send('input', { input, path:path.value, ack:receiver.acknowledged, controlAck:controlReceiver.acknowledged, commands:commands.slice(0, 4) });
        }
      } catch (error) {
        console.warn('试炼同步失败', error);
        void transport.close('试炼状态无法同步，请返回主页重开房间。');
      }
    }

    async function enter(code) {
      if (busy || room) return;
      const action = ++actionGeneration;
      seq = peerSeq = commandId = commandAck = 0; remote = neutral();
      busy = true; lobbyState(); status.textContent = code ? '正在加入房间…' : '正在创建房间…';
      try { await transport.open(code); }
      catch (error) {
        if (opened && action === actionGeneration) { console.warn('双人试炼连接失败', error); closed(code ? '加入失败，请检查房号后重试' : '创建房间失败，请重试'); }
      } finally { if (action === actionGeneration) { busy = false; lobbyState(); } }
    }
    function leave() {
      if (!opened) return;
      ++actionGeneration; opened = false; busy = false;
      cancelAnimationFrame(frame); void transport.close(); closed('');
      panel.hidden = true; menu.inert = false; button.focus(); onExit();
    }
    function openJoinForm() { joinForm.hidden = false; showJoin.setAttribute('aria-expanded', 'true'); }
    function offerInvite() {
      if (!pendingInvite) return;
      invite.value = pendingInvite; pendingInvite = ''; inviteBadge.hidden = true;
      openJoinForm(); status.textContent = '收到好友邀请';
    }
    function receiveInvite(options) {
      const code = invitationRoom(options);
      if (code && code !== room?.id) { pendingInvite = code; inviteBadge.hidden = false; if (opened && !room && !busy) { offerInvite(); lobbyState(); } }
    }

    button.hidden = false;
    button.addEventListener('click', () => {
      if (opened || !canOpen()) return;
      opened = true; onEnter(); menu.inert = true; panel.hidden = false;
      joinForm.hidden = true; showJoin.setAttribute('aria-expanded', 'false'); invite.value = '';
      offerInvite(); lobbyState(); (validRoomId(invite.value?.trim()) ? join : create).focus();
      last = null; frame = requestAnimationFrame(loop);
    });
    exit.addEventListener('click', leave);
    try { receiveInvite(tap.getLaunchOptionsSync?.()); } catch {}
    try { tap.onShow?.(receiveInvite); } catch {}
    create.addEventListener('click', () => void enter(''));
    showJoin.addEventListener('click', () => { openJoinForm(); invite.focus(); });
    join.addEventListener('click', () => { if (invite.value.trim()) void enter(invite.value.trim()); });
    invite.addEventListener('input', lobbyState);
    invite.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) join.click(); });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); leave(); return; }
      if (event.key !== 'Tab' || matchStarted) return;
      const controls = [...panel.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)')].filter(control => !control.closest('[hidden], [inert]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    });
    roomCode.addEventListener('focus', () => roomCode.select());
    get('copy').addEventListener('click', async () => {
      const currentRoom = room;
      if (!currentRoom) return;
      try {
        if (typeof tap.setClipboardData === 'function') await new Promise((resolve, reject) => tap.setClipboardData({ data:currentRoom.id, success:resolve, fail:reject }));
        else await navigator.clipboard.writeText(currentRoom.id);
        if (room === currentRoom && !matchStarted) status.textContent = '已复制房号';
      } catch { if (room === currentRoom && !matchStarted) { roomCode.focus(); status.textContent = '请选择并复制房号'; } }
    });
    start.addEventListener('click', () => {
      if (!room?.host || room.players.length !== 2 || !ready || matchStarted || !paths.includes(path.value)) return;
      sender = arena.createSender();
      controlSender = arena.createSender();
      begin({ seed:room.id, paths:[path.value, peerPath] });
    });
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
    return { isOpen:() => opened, leave };
  }
  return { mount };
})();
