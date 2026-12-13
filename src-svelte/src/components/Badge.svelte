<script lang="ts">
  /**
     * Badge — Small pill-style indicator with optional icon and label.
     * Supports filled, outlined, and subtle-outline render modes across semantic color themes.
     */
  import type { Component } from 'svelte';

  type BadgeVariant = 'default' | 'success' | 'warning' | 'danger';
  type BadgeMode = 'filled' | 'outline' | 'subtle' | 'solid' | 'bright';

  interface Props {
    variant?: BadgeVariant;
    mode?: BadgeMode;
    icon?: Component;
    class?: string;
    children?: import('svelte').Snippet;
    [key: string]: unknown;
  }

  let {
    variant = 'default',
    mode = 'filled',
    icon: Icon,
    class: extraClass = '',
    children,
    ...attrs
  }: Props = $props();

  // Every variant and mode, spelled out in full. Tailwind emits a class only
  // when it can read the whole name in the source, so a name put together from
  // pieces at run time has no CSS behind it. The subtle mode of the colored
  // variants is a plain outline in the variant color, which is how it has
  // always rendered. The default variant is neutral: it takes its color from
  // the text, so it shows on any surface.
  const BADGE_CLASSES: Record<BadgeVariant, Record<Exclude<BadgeMode, 'bright'>, string>> = {
    default: {
      filled: 'bg-text-secondary/20 text-text',
      outline: 'border border-text-secondary/40 text-text-secondary',
      subtle: 'bg-text-secondary/10 text-text outline outline-1 -outline-offset-1 outline-text-secondary/20',
      solid: 'bg-text-secondary/90 text-surface'
    },
    success: {
      filled: 'bg-success/20 text-success',
      outline: 'border border-success/40 text-success',
      subtle: 'text-success outline outline-1 -outline-offset-1 outline-success',
      solid: 'bg-success/90 text-white'
    },
    warning: {
      filled: 'bg-warning/20 text-warning',
      outline: 'border border-warning/40 text-warning',
      subtle: 'text-warning outline outline-1 -outline-offset-1 outline-warning',
      solid: 'bg-warning/90 text-white'
    },
    danger: {
      filled: 'bg-danger/20 text-danger',
      outline: 'border border-danger/40 text-danger',
      subtle: 'text-danger outline outline-1 -outline-offset-1 outline-danger',
      solid: 'bg-danger/90 text-white'
    }
  };

  /* Look up the class string for a variant + mode combination */
  function badgeClassFor(variant: BadgeVariant, mode: BadgeMode): string {
    if (mode === 'bright') return 'bg-violet-500 text-white';
    return BADGE_CLASSES[variant][mode];
  }

  /* Derive the active class string from variant and render mode */
  let badgeClass = $derived(badgeClassFor(variant as BadgeVariant, mode as BadgeMode));
</script>

<span
  class="inline-flex items-center justify-center rounded-full px-2.5 py-0.5 text-sm whitespace-nowrap {badgeClass} {extraClass}"
  data-testid="badge"
  {...attrs}
>
  {#if Icon}
    <Icon size={14} class="-ms-1 me-1.5" />
  {/if}
  {#if children}
    {@render children()}
  {/if}
</span>
