# dsh-workspace-groups

**给 DeepSeek Harness 的工作区加一层虚拟分组。** 项目多了以后，左侧栏是一部平铺列表，找起来很累；
这个插件让你像文件资源管理器一样把项目拖进分组，而**磁盘上的目录和绝对路径一个字节都不变**。

<!-- 截图待补 -->

## 它做什么

- **接管左侧栏的工作区列表**：项目按分组显示成一层树，组内可折叠；每个项目下挂它自己的会话
- 把项目**拖进/拖出**分组；组内拖动排序
- 分组可重命名、折叠、删除；删除分组只是把项目放回「未分组」，**不删项目、不删会话**
- 新项目自动进入「未分组」，不会丢
- 分组结构**全局共享**：换 profile 看到的是同一套分类

### 接管是怎么做到的

宿主把左侧栏那块做成了一个“独占”插槽（`sidebar.workspaces`，只允许一个注册者），默认由宿主的
`dsh-client-ui-workspace` 占用。但插槽实现支持**按 priority 遮蔽**：

> single slot … already has a registration at priority 0 — register at a different
> priority to shadow it (**lowest renders**)

插件用 `priority: -1` 注册同一插槽，就把宿主那份显示换成了分组树——不需要改宿主源码。

### 想换回原生列表

打开「分组」面板，底部有 **切回原生列表** 按钮，点一下左侧栏就交回宿主（再点一次切回来，立即生效，不用重启）。

也可以在 `cordis.patch.yml` 里把 `sidebar` 固定成 `native`：

```yaml
config:
  sidebar: native    # groups（默认，接管）| native（保留宿主列表）
```

配置里的 `native` 优先级最高，面板按钮翻不回来。

### 接管视图覆盖了什么 / 缺什么

已接回：**重命名工作区**（行内输入）与**删除工作区**（两步确认，只从 DSH 的列表里移除，不动磁盘）。
两者都做能力探测——宿主没暴露对应方法时按钮不出现，不会出现点了没反应的死按钮。

仍未接回（来自宿主原组件）：**新增工作区**、**会话搜索**、归档/置顶。

## 它不做什么

- 不移动、不重命名磁盘上的目录
- 不是标签系统：一个项目只属于一个分组（不复制、不重复渲染）
- 不做嵌套分组（保持一层，避免分类越理越乱）

## 安装

```sh
# 本地开发
dsh plugin --profile dev add E:\path\to\workspace-groups

# GitHub（钉死精确 commit，推荐）
dsh plugin --profile web add github:Wyh-4/dsh-workspace-groups#59bedec5e7034349723ea7d22bbc3bb1bfc182c2

# npm（钉死精确版本）
dsh plugin --profile web add --save-exact dsh-workspace-groups@0.1.0
```

桌面端用户：在「插件」页 → 添加插件，粘贴同样的 spec 字符串。装完**重启应用**才生效。

## 数据存在哪

只存「哪个工作区 UUID 属于哪个分组」，**不存路径**：

`$DSH_HOME/storages/workspace-groups.json`

```json
{
  "schema": 1,
  "groups": [{ "id": "g-7f3a", "name": "前端", "order": 0 }],
  "assignments": { "<workspace-uuid>": { "groupId": "g-7f3a", "order": 0 } },
  "collapse": { "g-7f3a": false }
}
```

工作区的路径与标题始终由宿主自己的 `storages/workspace.json` 维护，插件只做视图层。

## 开发

```sh
node tests/groups-store.test.mjs     # 数据层：分组规则与不变式
node tests/host-route.test.mjs       # 宿主路由：鉴权 → 请求体 → 动作 → 原子写 → 响应
node tests/client-module.test.mjs    # 前端入口：真实模块 + 假 __ModuleLoader__
```

（`node --test tests/` 需要 spawn 子进程，在受限沙箱里会 EPERM；直接跑单文件即可，它在单进程内执行。）

已验证：数据层 13 项、宿主路由 7 项、前端模块 3 项全部通过；`dsh --profile web --dump-config`
确认插件进入启动层；真实启动 `web` profile 后路由返回 401（鉴权生效）、未知路径返回 404。

设计决策、数据模型与不变式见 [docs/design.md](./docs/design.md)。

## License

MIT
