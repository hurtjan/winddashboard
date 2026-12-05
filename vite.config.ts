import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	// Statische Testversion (GitHub Pages), siehe src/lib/config/staticBuild.ts.
	define: {
		__STATIC_BUILD__: JSON.stringify(process.env.PUBLIC_STATIC_TILES === '1'),
		// Geteilte Datenwurzel (Kacheln, /data, /labor-data); Default = Basispfad der Seite.
		__STATIC_DATA_BASE__: JSON.stringify(process.env.STATIC_DATA_BASE ?? process.env.BASE_PATH ?? ''),
		__STATIC_WATERMARK__: JSON.stringify(process.env.STATIC_WATERMARK ?? '')
	},
	server: {
		fs: {
			allow: [path.resolve('..', '..', '..', 'node_modules')]
		}
	}
});
