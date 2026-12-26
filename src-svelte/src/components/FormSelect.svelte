<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ChangeEventHandler } from 'svelte/elements';
  import { FORM_FIELD_CLASS } from '#lib/formControlClass.ts';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';

  interface Props {
    id: string;
    value: string;
    onchange: ChangeEventHandler<HTMLSelectElement>;
    'data-testid'?: string;
    /** The `<option>` elements. */
    children: Snippet;
  }

  let {
    id,
    value,
    onchange,
    'data-testid': dataTestId = '',
    children,
  }: Props = $props();
</script>

<!--
  A `<select>` on the settings-field surface. Deliberately not FormInput's
  uncontrolled-value workaround: that exists for Playwright's `.fill()` on text
  inputs, and a select is chosen by `value`, never filled.

  The browser puts its own arrow right at the border and gives no way to move it,
  so the select draws one itself. `form-select` hides the first one and gives the
  opened list the colors of the theme.
-->
<div class="relative">
  <select
    {id}
    value={value}
    {onchange}
    class="{FORM_FIELD_CLASS} form-select pe-9"
    data-testid={dataTestId || id}
  >
    {@render children()}
  </select>
  <ChevronDown size={16} class="absolute end-3 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
</div>
