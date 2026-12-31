/** An XMLHttpRequest that hands requests to a server handler, so the real transport talks to the real server. */
export function xhrTo(handler: (request: Request) => Promise<Response>, bodies: any[] = []) {
  return class {
    status = 0;
    readyState = 0;
    responseText = '';
    onprogress: (() => void) | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    open() {
      this.readyState = 1;
    }
    setRequestHeader() {}
    abort() {
      this.readyState = 4;
    }
    send(body: string) {
      bodies.push(JSON.parse(body));
      void handler(new Request('http://localhost/chat', { method: 'POST', body })).then(async (res) => {
        const text = await res.text();
        if (this.readyState === 4) return;
        this.status = res.status;
        this.responseText = text;
        this.readyState = 4;
        this.onload?.();
      });
    }
  };
}
