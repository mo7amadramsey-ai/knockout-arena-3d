// Drop-in offline WebSocket bridge implementing the socket.io API used by main.js
(function () {
  class MiniSocket {
    constructor() {
      this.handlers = new Map();
      this.queue = [];
      this.ws = null;
      this.closed = false;
      this.connect();
    }

    connect() {
      if (this.closed) return;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        while (this.queue.length > 0 && ws.readyState === WebSocket.OPEN) {
          ws.send(this.queue.shift());
        }
      });

      ws.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          const list = this.handlers.get(msg.e);
          if (list) {
            list.forEach((fn) => fn(msg.d));
          }
        } catch (_) {}
      });

      ws.addEventListener('close', () => {
        if (!this.closed) {
          setTimeout(() => this.connect(), 1000);
        }
      });

      ws.addEventListener('error', () => {
        try { ws.close(); } catch (_) {}
      });
    }

    on(event, fn) {
      if (!this.handlers.has(event)) this.handlers.set(event, []);
      this.handlers.get(event).push(fn);
      return this;
    }

    emit(event, data) {
      const payload = JSON.stringify({ e: event, d: data === undefined ? null : data });
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(payload);
      } else if (event !== 'input') {
        this.queue.push(payload);
      }
      return this;
    }
  }

  window.io = function () {
    return new MiniSocket();
  };
})();
