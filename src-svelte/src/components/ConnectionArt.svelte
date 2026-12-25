<script lang="ts">
  /**
   * ConnectionArt — The drawing beside the connect form. The bear from the logo
   * rises behind hills that take their colors from the theme.
   */
  import { asset } from '$app/paths';

  type Spot = readonly [x: number, y: number, size: number];

  const stars: Spot[] = [[150, 60, 1.4], [196, 170, 1.3], [250, 96, 1.3], [252, 258, 1.4], [302, 26, 1.6], [330, 196, 1.2], [368, 16, 1.2], [470, 22, 1.7], [574, 20, 1.6], [640, 186, 1.4], [662, 40, 1.8], [690, 262, 1.2], [716, 112, 1.3], [764, 64, 1.5], [816, 180, 1.3]];
  const rings = [234, 204, 174, 145, 117];
  const farTrees: Spot[] = [[294, 532, 0.5], [318, 528, 0.7], [342, 526, 0.55], [492, 534, 0.6], [518, 534, 0.8], [545, 534, 0.55]];
  const nearTrees: Spot[] = [[366, 566, 1.05], [396, 568, 0.7], [580, 576, 1.35], [642, 574, 2.35]];
</script>

<!-- The bear is in the middle of the drawing, so it stays centered however much a window cuts off at the sides. -->
<svg class="connection-art" viewBox="0 0 960 600" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  {#snippet trees(spots: Spot[])}
    {#each spots as [x, y, size] (x)}
      <path d="M0-60 11-39H5L17-19H7L22 2V14H-22V2L-7-19H-17L-5-39H-11Z" transform="translate({x} {y}) scale({size})" />
    {/each}
  {/snippet}

  <g class="art-stars">
    {#each stars as [x, y, size] (x)}<circle cx={x} cy={y} r={size} />{/each}
  </g>
  <g class="art-glow">
    {#each rings as r (r)}<circle cx="480" cy="404" {r} />{/each}
  </g>
  <image class="connection-logo" href={asset('glowing-bear.svg')} x="386" y="314" width="188" height="180" />
  <path class="art-peaks" d="M0 540 118 512 178 480 232 444 260 456 324 404 400 450 446 457 512 459 544 446 600 372 634 408 654 394 688 420 742 454 790 426 850 470 960 504V600H0Z" />
  <path class="art-snow" d="M600 372 621.1 394.3 611 401 603 391 594 405 585 395 578.7 400.1Z" />
  <path class="art-hills" d="M0 556 88 548C188 536 228 488 338 476S488 476 558 468 648 460 688 448 840 452 960 470V600H0Z" />
  <g class="art-woods">
    <path d="M0 572 128 562C228 552 318 512 418 524S598 528 688 496 860 480 960 500V600H0Z" />
    {@render trees(farTrees)}
  </g>
  <g class="art-front">
    <path d="M0 590 168 580C288 570 368 546 468 564S608 566 688 536 860 530 960 540V600H0Z" />
    {@render trees(nearTrees)}
  </g>
</svg>

<style>
  /* Every selector lies in :where() as in ConnectionForm, so custom CSS wins. */

  /* --sky is the light behind the hills and --near is the closest hill. The hills
     in between are mixed from the two. */
  :where(.connection-art) {
    --sky: color-mix(in oklab, var(--gb-panel), var(--gb-accent) 38%);
    --near: light-dark(color-mix(in oklab, var(--gb-accent), var(--gb-text) 45%), color-mix(in oklab, var(--gb-bg), #000 45%));
    position: absolute;
    z-index: -1;
    top: 0;
    left: calc(1.5rem + 28%);
    width: 100%;
    height: 100%;
    background: linear-gradient(var(--gb-panel) 20%, var(--sky) 78%);
    /* On a phone the text lies on the left, so the bear moves to the right and the
       drawing fades out toward the text. */
    mask-image: linear-gradient(90deg, transparent calc(10rem - 28%), #000 calc(14rem - 28%));
  }
  @media (min-width: 48rem) {
    :where(.connection-art) { left: 0; mask-image: none; }
  }
  :where(.art-stars) { fill: light-dark(transparent, var(--gb-text)); }
  :where(.art-glow) { fill: light-dark(rgb(255 255 255 / 0.17), color-mix(in oklab, var(--gb-accent), transparent 94%)); }
  :where(.art-peaks) { fill: color-mix(in oklab, var(--sky), var(--near) 22%); }
  :where(.art-snow) { fill: light-dark(#fff, color-mix(in oklab, var(--sky), #fff 55%)); }
  :where(.art-hills) { fill: color-mix(in oklab, var(--sky), var(--near) 45%); }
  :where(.art-woods) { fill: color-mix(in oklab, var(--sky), var(--near) 70%); }
  :where(.art-front) { fill: var(--near); }
</style>
