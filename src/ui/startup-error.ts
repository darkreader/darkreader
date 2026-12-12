export function showStartupError(error: unknown): void {
    const text = error instanceof Error ? `${error.message}\n${error.stack || ''}` : String(error || 'The background connection closed before returning settings.');
    document.body.replaceChildren();
    document.body.style.cssText = `margin:0;box-sizing:border-box;width:${location.pathname.includes('/popup/') ? '360px' : '100%'};max-width:100vw;height:auto;max-height:100vh;overflow:hidden;`;
    const panel = document.createElement('div');
    panel.style.cssText = 'box-sizing:border-box;padding:16px;width:100%;max-width:640px;max-height:540px;overflow:hidden;background:#141e24;color:#fff;font:14px sans-serif;';
    const title = document.createElement('h2');
    title.textContent = 'Dark Reader: falha ao abrir configurações';
    const details = document.createElement('pre');
    details.style.cssText = 'box-sizing:border-box;width:100%;height:220px;max-height:45vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;border:1px solid #316e7d;border-radius:6px;padding:10px;font:12px monospace;';
    details.textContent = text;
    const retry = document.createElement('button');
    retry.textContent = 'Tentar novamente';
    retry.onclick = () => location.reload();
    const copy = document.createElement('button');
    copy.textContent = 'Copiar erro completo';
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(text);
            copy.textContent = 'Copiado!';
        } catch {
            const field = document.createElement('textarea');
            field.value = text;
            field.style.cssText = 'position:fixed;left:-10000px;top:0;';
            panel.append(field);
            field.select();
            copy.textContent = document.execCommand('copy') ? 'Copiado!' : 'Falha ao copiar';
            field.remove();
        }
    };
    const buttons = document.createElement('div');
    buttons.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;';
    buttons.append(copy, retry);
    panel.append(title, details, buttons);
    document.body.append(panel);
}
