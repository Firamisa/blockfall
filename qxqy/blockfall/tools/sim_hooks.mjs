// 让千星模拟器插件的 dist/index.js 能在独立 Node 里加载：它只从 @deepseek-ai/dsh-tools 引入
// defineTool，而该 peer 依赖只在 DSH 安装目录里。这里用 Node 24 的同步 resolve hook 提供最小替身。
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-tools') {
      return {
        url: 'data:text/javascript,export function defineTool(x){return x}',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
