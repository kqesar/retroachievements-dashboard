<script lang="ts">
import type { Snippet } from 'svelte';
import { currentPath, navigate } from './router.svelte.ts';

interface IProps {
  href: string;
  class?: string;
  children: Snippet;
}

const { href, class: className = '', children }: IProps = $props();

const isActive = $derived(currentPath() === href);

function handleClick(event: MouseEvent): void {
  // Let the browser handle new-tab, download and modified clicks natively.
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

  event.preventDefault();
  navigate(href);
}
</script>

<a {href} class={className} aria-current={isActive ? 'page' : undefined} onclick={handleClick}>
  {@render children()}
</a>
