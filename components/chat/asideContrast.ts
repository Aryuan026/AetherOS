// The existing 10% light overlay lifts the two boundaries to about 120 and 190.
export function chatAsideTone(red: number, green: number, blue: number) {
    const lightness = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    return lightness < 106 ? 'pale' : lightness < 184 ? 'ink' : 'slate';
}

// The wallpaper covers the chat root, while the conversation scrolls over it.
// Decode a local wallpaper once. Scrolling only consults the small pixel map.
export function followAsideContrast(pane: HTMLElement, source: string) {
    const root = pane.parentElement;
    if (!root || !/^(?:data:image\/|blob:)/i.test(source)) return;

    const image = new Image();
    const width = 24, height = 40;
    let pixels: Uint8ClampedArray;
    const update = () => {
        const area = root.getBoundingClientRect();
        if (!area.width || !area.height) return;
        pane.querySelectorAll<HTMLElement>('[data-chat-aside]').forEach(node => {
            const box = node.getBoundingClientRect();
            if (box.bottom <= area.top || box.top >= area.bottom) return;
            const centerY = (Math.max(box.top, area.top) + Math.min(box.bottom, area.bottom)) / 2;
            const x = Math.floor(((box.left + box.right) / 2 - area.left) * width / area.width);
            const y = Math.floor((centerY - area.top) * height / area.height);
            const i = 4 * (y * width + x);
            const tone = chatAsideTone(pixels[i], pixels[i + 1], pixels[i + 2]);
            if (node.dataset.asideTone !== tone) node.dataset.asideTone = tone;
        });
    };
    const changes = new MutationObserver(update);
    const resize = new ResizeObserver(update);
    image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#eef0f3';
        ctx.fillRect(0, 0, width, height);
        try {
            ctx.drawImage(image, 0, 0, width, height);
            pixels = ctx.getImageData(0, 0, width, height).data;
        } catch {
            return; // Unreadable image: keep the default ink, without a second request.
        }
        changes.observe(pane, { subtree: true, childList: true });
        resize.observe(pane);
        pane.addEventListener('scroll', update, { passive: true });
        update();
    };
    image.src = source;
    return () => {
        image.onload = null;
        changes.disconnect();
        resize.disconnect();
        pane.removeEventListener('scroll', update);
        pane.querySelectorAll('[data-aside-tone]').forEach(node => node.removeAttribute('data-aside-tone'));
    };
}
