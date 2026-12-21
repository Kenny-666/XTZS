const XTZSTapCoopUi = (() => {
  const neutral = () => ({ x:0, y:0, attack:false });
  const inviteMode = 'xtzs-duo-v1';
  const validRoomId = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/\s|[\x00-\x1f\x7f]/.test(value);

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
    const scene = new URLSearchParams(query.sceneParam);
    const roomId = scene.get('roomId');
    return scene.get('mode') === inviteMode && scene.getAll('roomId').length === 1 && validRoomId(roomId) ? roomId : '';
  }

  function mount({ tap, stage, menu, button, stagePoint, hasStartupLogin, canOpen, onEnter, onExit }) {
    const arena = XTZSTapCoopArena;
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.id = 'coopPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '双人试炼');
    panel.innerHTML = `
      <div class="coop-shell">
        <button class="coop-btn coop-back" type="button" data-role="exit">‹　返回主页</button>
        <div class="coop-card" data-role="lobby">
          <header class="coop-head">
            <span class="coop-seal" aria-hidden="true">合</span>
            <div><p class="coop-kicker">玄剑宗 · 双人协作</p><h2>双人试炼</h2></div>
          </header>
          <div class="coop-card-body">
            <p class="coop-note">与好友并肩迎战四波敌人，不影响单人存档。</p>
            <div class="coop-entry" data-role="entry">
              <button class="coop-btn coop-primary" type="button" data-role="create">创建房间</button>
              <div class="coop-join">
                <label for="coopInvite">好友房间号</label>
                <div class="coop-field-row">
                  <input id="coopInvite" data-role="invite" placeholder="输入房间号" maxlength="128" autocomplete="off" spellcheck="false">
                  <button class="coop-btn" type="button" data-role="join">加入</button>
                </div>
              </div>
            </div>
            <div class="coop-room" data-role="room-line" hidden>
              <div class="coop-room-code">
                <label for="coopRoomCode">房间号</label>
                <input id="coopRoomCode" data-role="room" readonly>
              </div>
              <div class="coop-room-meta">
                <span class="coop-eyebrow">房间成员</span>
                <p data-role="occupancy"></p>
              </div>
              <div class="coop-room-actions">
                <button class="coop-btn coop-primary" type="button" data-role="start" hidden>开始试炼</button>
              </div>
            </div>
          </div>
        </div>
        <p class="coop-status" data-role="status" role="status"></p>
        <div class="coop-match" data-role="match" hidden>
          <canvas width="960" height="540" aria-label="双人试炼战场"></canvas>
          <button class="coop-btn coop-primary" type="button" data-role="attack">出剑 · 按住连击</button>
          <small>方向键／WASD／拖动战场移动，空格出剑</small>
        </div>
      </div>`;
    stage.appendChild(panel);
    const get = role => panel.querySelector(`[data-role="${role}"]`);
    const canvas = panel.querySelector('canvas'), ctx = canvas.getContext('2d');
    const status = get('status'), lobby = get('lobby'), match = get('match'), exit = get('exit');
    const invite = get('invite'), roomCode = get('room'), start = get('start'), create = get('create'), join = get('join');
    const attackButton = get('attack');
    let pendingInvite = '';
    const inviteBadge = document.createElement('small');
    inviteBadge.textContent = '有邀请';
    inviteBadge.hidden = true;
    button.appendChild(inviteBadge);
    const entry = get('entry'), occupancy = get('occupancy');
    let room, sim, snapshot, previous, shownAt, opened = false, busy = false, ready = false, matchStarted = false;
    let frame, last, lastPeer, seq = 0, peerSeq = 0, finishedAt, remote = neutral(), drag, attackPointer;
    let actionGeneration = 0, attackUntil = 0;
    const keys = new Set();
    const now = () => performance.now();

    function controls() {
      const x = +(['d','arrowright'].some(k => keys.has(k))) - +(['a','arrowleft'].some(k => keys.has(k)));
      const y = +(['s','arrowdown'].some(k => keys.has(k))) - +(['w','arrowup'].some(k => keys.has(k)));
      return arena.readInput({ x:drag?.dx ?? x, y:drag?.dy ?? y,
        attack:keys.has(' ') || attackPointer != null || now() < attackUntil });
    }

    function resetControls() { keys.clear(); drag = null; attackPointer = null; attackUntil = 0; }
    function lobbyState() {
      entry.hidden = !!room;
      create.disabled = invite.disabled = busy || !!room;
      join.disabled = create.disabled || !validRoomId(invite.value?.trim());
      get('room-line').hidden = !room;
      roomCode.value = room?.id ?? '';
      occupancy.textContent = room ? `${room.players.length} / 2 · ${room.host ? '你是房主' : '你是队友'}` : '';
      start.hidden = !room?.host || room.players.length !== 2 || !ready;
    }

    function updateSnapshot(next) {
      if (!matchStarted) {
        matchStarted = true;
        lobby.hidden = true;
        match.hidden = false;
        exit.focus();
      }
      if (next.tick !== snapshot?.tick) {
        previous = snapshot;
        shownAt = now();
      }
      snapshot = next;
      const hp = `生命 ${next.players[0].hp} / ${next.players[1].hp}`;
      const text = next.status === 'won' ? '试炼成功 · 返回主页后可再开一局。' : next.status === 'lost' ? '试炼失败 · 返回主页后可再挑战。' :
        `第 ${next.wave} / ${next.waves} 波 · ${hp}${next.nextWave ? ' · 下一波即将到来' : ''}`;
      if (status.textContent !== text) status.textContent = text;
      if (next.status !== 'playing' && finishedAt == null) finishedAt = now();
    }

    function paint(time) {
      if (!snapshot || !ctx) return;
      const { width, height, players, enemies } = snapshot;
      const mix = Math.min(1, Math.max(0, (time - shownAt) / 135));
      ctx.fillStyle = '#172936'; ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = '#324a56'; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = 0; x <= width; x += 48) { ctx.moveTo(x,0); ctx.lineTo(x,height); }
      for (let y = 0; y <= height; y += 45) { ctx.moveTo(0,y); ctx.lineTo(width,y); }
      ctx.stroke();
      function circle(entity, before, radius, color) {
        const x = before ? before.x + (entity.x - before.x) * mix : entity.x;
        const y = before ? before.y + (entity.y - before.y) * mix : entity.y;
        ctx.beginPath(); ctx.arc(x,y,radius,0,Math.PI*2); ctx.fillStyle = color; ctx.fill();
        return { x, y };
      }
      enemies.forEach(enemy => circle(enemy, previous?.wave === snapshot.wave ? previous.enemies.find(other => other.id === enemy.id) : null, 12, '#f07a73'));
      players.forEach((player,i) => {
        const color = player.hp ? (i === 0 ? '#68e0c4' : '#ffc578') : '#87919a';
        const pos = circle(player, previous?.players[i], 14, color);
        if (player.attackTicks) {
          ctx.beginPath(); ctx.arc(pos.x,pos.y,96,0,Math.PI*2); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();
        }
        ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
        ctx.fillText(i === (room?.host ? 0 : 1) ? '你' : '队友',pos.x,pos.y-21);
      });
    }

    function closed(message) {
      room = sim = snapshot = previous = null;
      ready = matchStarted = false;
      finishedAt = null;
      resetControls();
      lobby.hidden = false;
      match.hidden = true;
      lobbyState();
      status.textContent = message;
    }

    const transport = XTZSTapMultiplayer.create({ tap, now, hasStartupLogin,
      onRoom(info) {
        const entered = !room;
        room = info;
        if (!matchStarted) status.textContent = info.players.length === 2 ? '两人已入房，等待房主开始。' : '等待好友加入 · 可把房间号发给好友。';
        lobbyState();
        if (entered) exit.focus();
      },
      onMessage(packet, sender) {
        if (!Number.isSafeInteger(packet.seq) || packet.seq <= peerSeq) return;
        if (room.host && sender !== room.ownerId && ['ready','input'].includes(packet.kind)) {
          const input = packet.kind === 'input' ? arena.readInput(packet.data) : null;
          if (packet.kind === 'input' ? !input || !sim : sim || packet.data !== null) return;
          lastPeer = now();
          peerSeq = packet.seq;
          if (input) remote = input;
          else if (!ready) {
            ready = true;
            lobbyState();
            if (document.activeElement === document.body || document.activeElement === exit) start.focus();
          }
        } else if (!room.host && sender === room.ownerId && packet.kind === 'state') {
          const state = arena.readSnapshot(packet.data);
          if (!state || (snapshot && state.tick < snapshot.tick) || (finishedAt != null && state.status !== snapshot.status)) return;
          lastPeer = now(); peerSeq = packet.seq;
          updateSnapshot(state);
        }
      },
      onClosed(message) {
        if (finishedAt != null) { void releaseMatch(); return; }
        closed(message);
      },
    });

    let released = false;
    function releaseMatch() {
      released = true;
      return transport.close();
    }

    function send(kind, value) { if (transport.send(kind, seq + 1, value)) seq++; }
    function loop(time) {
      if (!opened) return;
      frame = requestAnimationFrame(loop);
      const dt = last == null ? 0 : (time - last) / 1000;
      last = time;
      if (room?.players.length !== 2) return;
      if (matchStarted && finishedAt == null && time - lastPeer > 4000) {
        void transport.close('队友长时间无响应，本局已结束。');
        return;
      }
      if (!released && finishedAt != null && time - finishedAt > (room.host ? 1800 : 2400)) void releaseMatch();
      if (!released) {
        if (room.host && sim) {
          if (finishedAt == null) {
            sim.step(dt, [controls(), time - lastPeer <= 600 ? remote : neutral()]);
            updateSnapshot(sim.snapshot());
          }
          send('state', snapshot);
        } else if (!room.host && finishedAt == null) {
          if (matchStarted) send('input', controls());
          else send('ready', null);
        }
      }
      paint(time);
    }

    async function enter(code) {
      if (busy || room) return;
      const action = ++actionGeneration;
      seq = peerSeq = 0; remote = neutral(); released = false;
      busy = true;
      lobbyState();
      status.textContent = '正在连接 TapTap…';
      try { await transport.open(code); }
      catch (error) { if (opened && action === actionGeneration) closed(error.message); }
      finally { if (action === actionGeneration) { busy = false; lobbyState(); } }
    }
    function leave() {
      if (!opened) return;
      ++actionGeneration;
      opened = false;
      busy = false;
      cancelAnimationFrame(frame);
      void transport.close();
      closed('');
      panel.hidden = true;
      menu.inert = false;
      button.focus();
      onExit();
    }
    function receiveInvite(options) {
      const code = invitationRoom(options);
      if (code && code !== room?.id) {
        pendingInvite = code;
        inviteBadge.hidden = false;
        if (opened && !room && !busy) { offerInvite(); lobbyState(); }
      }
    }
    function offerInvite() {
      if (!pendingInvite) return;
      invite.value = pendingInvite;
      pendingInvite = '';
      inviteBadge.hidden = true;
      status.textContent = '收到好友邀请，确认房间号后点「加入」。';
    }

    button.hidden = false;
    button.addEventListener('click', () => {
      if (opened || !canOpen()) return;
      opened = true;
      onEnter();
      menu.inert = true;
      panel.hidden = false;
      offerInvite();
      lobbyState();
      (validRoomId(invite.value?.trim()) ? join : create).focus();
      last = null;
      frame = requestAnimationFrame(loop);
    });
    exit.addEventListener('click', leave);
    try { receiveInvite(tap.getLaunchOptionsSync?.()); } catch {}
    try { tap.onShow?.(receiveInvite); } catch {}
    create.addEventListener('click', () => void enter(''));
    join.addEventListener('click', () => { if (invite.value.trim()) void enter(invite.value.trim()); });
    invite.addEventListener('input', lobbyState);
    invite.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) join.click(); });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        leave();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...panel.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
        .filter(control => !control.closest('[hidden], [inert]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    });
    roomCode.addEventListener('focus', () => roomCode.select());
    start.addEventListener('click', () => {
      if (!room?.host || room.players.length !== 2 || !ready || sim) return;
      sim = arena.create();
      lastPeer = now();
      updateSnapshot(sim.snapshot());
    });
    const gameKey = /^(w|a|s|d|arrowup|arrowdown|arrowleft|arrowright| )$/;
    for (const type of ['keydown','keyup']) window.addEventListener(type, event => {
      if (!opened || !matchStarted || !gameKey.test(event.key.toLowerCase()) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const key = event.key.toLowerCase();
      if (type === 'keydown') { keys.add(key); if (key === ' ' && !event.repeat) attackUntil = now() + 240; }
      else keys.delete(key);
    }, true);
    canvas.addEventListener('pointerdown', event => {
      if (drag || event.button !== 0) return;
      drag = { id:event.pointerId, ...stagePoint(event.clientX, event.clientY), dx:0, dy:0 };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const { x, y } = stagePoint(event.clientX, event.clientY);
      drag.dx = (x - drag.x) / 32;
      drag.dy = (y - drag.y) / 32;
    });
    attackButton.addEventListener('pointerdown', event => {
      if (attackPointer != null || event.button !== 0) return;
      attackPointer = event.pointerId; attackUntil = now() + 240;
      attackButton.setPointerCapture(event.pointerId);
    });
    attackButton.addEventListener('click', event => { if (event.detail === 0) attackUntil = now() + 240; });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
      canvas.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = null; });
      attackButton.addEventListener(type, event => { if (attackPointer === event.pointerId) attackPointer = null; });
    }
    window.addEventListener('blur', resetControls);
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
    return { isOpen:() => opened };
  }

  return { mount };
})();
