<script lang="ts">
	import { STATIC_BUILD } from '$lib/config/staticBuild';
	import LaborApp from '$lib/labor/ui/LaborApp.svelte';
</script>

<svelte:head>
	<title>{STATIC_BUILD ? 'Flächenlabor · iqopi wk test (Entwurf)' : 'Flächenlabor · Winddashboard'}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<LaborApp />
