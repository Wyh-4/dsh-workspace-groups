# 发布与开源

这份文档记的是「怎么把它发出去、别人怎么装」，以及发布前必须过的检查。

## 为什么这个插件不需要构建

`lib/index.js`（宿主侧）是普通 ESM，`lib/client.js`（浏览器侧）是宿主认的
`window.__ModuleLoader__.load({ id, factory })` 形式，两者都是**手写、可直接运行**的产物，
仓库里提交的就是最终文件。

这带来两个好处：

1. **没有 `prepare` 脚本**：pnpm 从 git 安装时不会触发构建。默认情况下 pnpm 会拦构建脚本，
   要求安装者在 profile 的 `pnpm-workspace.yaml` 里加 `allowBuilds` 才放行——多数用户会卡在这一步。
   本插件绕开了它。
2. 装完即可用，不需要用户装 TypeScript / tsdown / 打包器。

**改代码时不要引入构建步骤**，否则上面两条都不再成立。

## 发布前检查清单

```sh
node tests/groups-store.test.mjs     # 期望 18 passed
node tests/host-route.test.mjs       # 期望 10 passed
node tests/client-module.test.mjs    # 期望 3 passed
node --check lib/index.js
node --check lib/client.js
```

再确认：

- [ ] `package.json` 的 `files` 里没有多余文件（不该把 `.env`、临时日志打进去）
- [ ] `cordis.patch.yml` 里的 `name` 与 `package.json` 的 `name` 一致（不一致会挂载失败）
- [ ] `dsh.bundle.patch` 指向 `./cordis.patch.yml`
- [ ] 没有 `prepare` / `postinstall` / `preinstall` / `install` 脚本（`node -e "console.log(require('./package.json').scripts)"` 应为 undefined）
- [ ] `engines.dsh` 与实测通过的宿主版本匹配
- [ ] 版本号递增；README 里的版本号与之同步

## 发布到 GitHub

```sh
git init
git add .
git commit -m "feat: workspace groups plugin"
git remote add origin git@github.com:Wyh-4/dsh-workspace-groups.git
git push -u origin main
```

推完取精确 commit，写进安装说明：

```sh
git rev-parse HEAD
```

别人就能装到**你验证过的那个版本**，而不是随时会变的默认分支：

```sh
dsh plugin --profile web add github:Wyh-4/dsh-workspace-groups#59bedec5e7034349723ea7d22bbc3bb1bfc182c2
```

## 发布到 npm

```sh
npm publish --access public
```

注意 pnpm 11 默认有 **24 小时发布等待期**：刚发布的版本，用户只输入包名或 `@latest` 可能装到上一版。
所以安装说明里一律写**精确版本**：

```sh
dsh plugin --profile web add --save-exact dsh-workspace-groups@0.1.0
```

## 桌面端用户

在「插件」页 →「添加插件」里粘贴同样的 spec 字符串即可，装完必须**重启应用**才生效
（客户端模块要新进程才会重新加载）。

## 想捐给 DSH 插件市场

仓库根目录保持：`package.json`、`cordis.patch.yml`、`lib/`、`README.md`、`LICENSE`。
市场侧的收录规则以 DSH 官方为准；`engines.dsh` 和 `dsh.bundle.patch` 是它们会核对的字段。
