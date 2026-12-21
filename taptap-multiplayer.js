const XTZSTapMultiplayer = (() => {
  const roomType = 'xtzs-duo-v6';
  const id = value => typeof value === 'string' && value.length <= 128 && value.length > 0 && !/\s|[\x00-\x1f\x7f]/.test(value);
  const bytes = text => encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, 'x').length;
  const fits = text => typeof text === 'string' && text.length <= 2048 && bytes(text) <= 2048;
  const message = (room, kind, seq, data) => JSON.stringify({ v:1, room, kind, seq, data });

  function create({ tap, hasStartupLogin = () => false, onRoom = () => {}, onMessage = () => {}, onClosed = () => {}, now = Date.now, timeoutMs = 8000 }) {
    let battle, listener, operation, closing, room, playerId, nextSend = 0, pendingSend, entered;
    let generation = 0;

    function call(target, method, data) {
      return new Promise((resolve, reject) => {
        const fail = raw => reject(new Error(`${method} 失败${Number.isSafeInteger(raw?.errno ?? raw?.code) ? ` (${raw.errno ?? raw.code})` : ''}`));
        const timer = setTimeout(() => fail(), timeoutMs);
        const finish = callback => value => { clearTimeout(timer); callback(value); };
        try { target[method]({ ...(data === undefined ? {} : { data }), success:finish(resolve), fail:finish(fail) }); }
        catch (error) { finish(fail)(error); }
      });
    }

    function publish() {
      onRoom({ ...room, players:[...room.players], playerId, host:room.ownerId === playerId });
    }

    function close(reason = '') {
      if (closing) return closing;
      const target = battle, registered = listener, active = operation, joined = !!room;
      generation++;
      battle = listener = room = playerId = pendingSend = entered = null;
      nextSend = 0;
      if (registered) { try { target.unregisterListener(registered); } catch {} }
      closing = (async () => {
        await active?.catch(() => {});
        if (target) {
          if (joined) await call(target, 'leaveRoom').catch(() => {});
          await call(target, 'disconnect').catch(() => {});
        }
      })().finally(() => { closing = null; });
      if (reason) onClosed(reason);
      return closing;
    }

    function open(invite = '') {
      if (closing || operation || battle) return Promise.reject(new Error('联机服务正在使用，请稍后再试。'));
      if (invite && !id(invite)) return Promise.reject(new Error('房间号格式不正确。'));
      const token = ++generation;
      const current = () => { if (token !== generation) throw new Error('联机已取消。'); };
      const flight = (async () => {
        if (!hasStartupLogin()) {
          const login = await call(tap, 'login');
          current();
          if (typeof login?.code !== 'string' || !login.code) throw new Error('TapTap 未返回登录凭据。');
        }
        const target = tap.getOnlineBattleManager?.();
        if (!target) throw new Error('当前 TapTap 客户端不支持多人联机。');
        battle = target;
        const active = () => token === generation;
        const lost = info => {
          if (active() && room && (!info?.roomId || info.roomId === room.id) && room.players.includes(info?.playerId)) {
            void close('玩家已离线或离开房间。');
          }
        };
        listener = {
          onPlayerEntered(info) {
            if (!active() || !id(info?.playerInfo?.id)) return;
            if (!room) { entered.set(info.roomId, info.playerInfo.id); return; }
            if (room.id === info.roomId && !room.players.includes(info.playerInfo.id) && room.players.length < 2) {
              room.players.push(info.playerInfo.id); publish();
            }
          },
          onPlayerLeft:lost, onPlayerOffline:lost, onPlayerKicked:lost,
          onDisconnected() { if (active()) void close('联机连接已断开。'); },
          onBattleServiceError() { if (active()) void close('TapTap 联机服务暂不可用。'); },
          onCustomMessageReceived(info) {
            if (!active() || !room || info?.playerId === playerId || !room.players.includes(info?.playerId)) return;
            let packet;
            try {
              const raw = info.msg ?? info.message;
              const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
              if (!fits(text)) return;
              packet = JSON.parse(text);
            } catch { return; }
            if (packet?.v === 1 && packet.room === room.id) onMessage(packet, info.playerId);
          },
        };
        entered = new Map();
        target.registerListener(listener);
        const connected = await call(target, 'connect');
        current();
        playerId = connected?.playerId;
        if (!id(playerId)) throw new Error('TapTap 未返回玩家编号。');
        const result = await (invite ? call(target, 'joinRoom', { roomId:invite }) :
          call(target, 'createRoom', { roomCfg:{ maxPlayerCount:2, type:roomType, name:'仙途双人试炼', matchParams:{ level:'1', score:'0' } } }));
        if (token !== generation) {
          await call(target, 'leaveRoom').catch(() => {});
          current();
        }
        const info = result?.roomInfo;
        if (!id(info?.id) || !id(info.ownerId)) throw new Error('TapTap 返回的房间信息不完整。');
        const players = [...new Set([info.ownerId, playerId, ...(Array.isArray(info.players) ? info.players.map(p => p?.id).filter(id) : []), entered.get(info.id)].filter(id))];
        room = { id:info.id, ownerId:info.ownerId, players };
        if (info.type !== roomType || players.length > 2 || (!invite && info.ownerId !== playerId)) throw new Error('此房间不是当前版本的双人试炼。');
        publish();
      })();
      operation = flight;
      return flight.finally(() => {
        if (operation === flight) operation = null;
      }).catch(async error => {
        if (generation === token) await close();
        throw error;
      });
    }

    function canSend() {
      return !!room && room.players.length === 2 && !pendingSend && now() >= nextSend;
    }

    function send(kind, seq, data) {
      if (!canSend()) return false;
      const time = now();
      const msg = message(room.id, kind, seq, data);
      if (!fits(msg)) throw new Error('联机消息超过 2048 字节。');
      const token = generation;
      nextSend = time + 150;
      pendingSend = call(battle, 'sendCustomMessage', { msg, type:0 }).catch(() => {
        if (token === generation) void close('联机消息发送失败，请重开房间。');
      }).finally(() => { if (token === generation) pendingSend = null; });
      return true;
    }

    return { open, close, canSend, send,
      remaining:(kind, seq, data) => room ? Math.max(0, 2048 - bytes(message(room.id, kind, seq, data))) : 0,
      fits:(kind, seq, data) => !!room && fits(message(room.id, kind, seq, data)) };
  }

  return { create };
})();

if (typeof module === 'object' && module.exports) module.exports = XTZSTapMultiplayer;
