// The topic modal's modes line: shown only when WeeChat reported modes.
// Unknown (field absent, e.g. legacy relay on WeeChat < 4.3) and empty ("")
// both render nothing — a placeholder would let "unknown" read as "this
// channel has no modes".
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import TopicModal from '#components/TopicModal.svelte';

const components: Record<string, unknown>[] = [];

function render<Props extends Record<string, unknown>>(component: Component<Props>, props: Props) {
    const target = document.createElement('div');
    document.body.appendChild(target);
    components.push(mount(component, { target, props }));
    flushSync();
    return target;
}

afterEach(() => {
    for (const component of components.splice(0)) unmount(component as Parameters<typeof unmount>[0]);
    document.body.replaceChildren();
});

describe('topic modal modes line', () => {
    it('shows the raw mode string when modes are reported', () => {
        const target = render(TopicModal, { bufferName: '#chan', modes: '+nt' });
        const line = target.querySelector('[data-testid="topic-modal-modes"]');
        expect(line).not.toBeNull();
        expect(line?.textContent).toContain('+nt');
    });

    it('shows arguments as part of the raw string', () => {
        const target = render(TopicModal, { bufferName: '#chan', modes: '+lm 50' });
        expect(target.querySelector('[data-testid="topic-modal-modes"]')?.textContent).toContain('+lm 50');
    });

    it('renders nothing when modes are unknown', () => {
        const target = render(TopicModal, { bufferName: '#chan' });
        expect(target.querySelector('[data-testid="topic-modal-modes"]')).toBeNull();
    });

    it('renders nothing when the server reports no modes', () => {
        const target = render(TopicModal, { bufferName: '#chan', modes: '' });
        expect(target.querySelector('[data-testid="topic-modal-modes"]')).toBeNull();
    });
});
