/**
 * 把工具页面板打成 IIFE：`src/schedule_planner/ui/planner.js` 与 `planner.css`。
 * vue / ant-design-vue / 图标 / dayjs 等由宿主 `__AUTO_MAS_HOST__` 提供，不打进产物。
 */
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'

const outDir = resolve(import.meta.dirname, '../src/schedule_planner/ui')

const globals = {
  vue: '__AUTO_MAS_HOST__.vue',
  'vue-i18n': '__AUTO_MAS_HOST__.vueI18n',
  'ant-design-vue': '__AUTO_MAS_HOST__.antd',
  '@ant-design/icons-vue': '__AUTO_MAS_HOST__.icons',
  '@auto-mas/host': '__AUTO_MAS_HOST__.host',
  '@auto-mas/ui': '__AUTO_MAS_HOST__.ui',
  '@auto-mas/blocks': '__AUTO_MAS_HOST__.blocks',
  vuedraggable: '__AUTO_MAS_HOST__.vuedraggable',
  dayjs: '__AUTO_MAS_HOST__.dayjs',
}

await build({
  configFile: false,
  root: import.meta.dirname,
  publicDir: false,
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir,
    emptyOutDir: false,
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    lib: {
      entry: resolve(import.meta.dirname, 'src/entries/planner.ts'),
      name: '__AUTO_MAS_PLUGIN_MODULE__',
      formats: ['iife'],
      fileName: () => 'planner.js',
    },
    rolldownOptions: {
      external: Object.keys(globals),
      output: {
        exports: 'default',
        globals,
        assetFileNames: info =>
          info.names?.some(file => file.endsWith('.css')) ? 'planner.css' : '[name][extname]',
      },
    },
  },
})
