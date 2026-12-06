# dsh-workspace-groups 设计

## 目标

DSH 左侧栏的工作区（项目）是一部平铺列表：项目一多就很难找。本插件在**不改变任何项目绝对路径**的前提下，
给工作区加一层「虚拟分组」：像文件资源管理器一样把项目拖进分组，分组结构单独持久化。

本项目只做**视图层与元数据**，不动 `workspace.json` 里的 `path`，不动磁盘上的目录。

## 已锁定的产品决策

| 决策 | 结论 | 理由 |
| --- | --- | --- |
| 分组层级 | **一层**，不嵌套 | 够用、状态简单、UI 不易做烂 |
| 项目归属 | **单归属**：一个项目只能在一个分组里 | 避免同一项目重复渲染/重复占资源；「复制」用不上 |
| 兜底 | 自动「未分组」分组，收纳所有未归组项目 | 新项目不会消失，不能丢 |
| 存储范围 | **全局共享**（所有 profile 看到同一套分组） | 换 profile 分类不变 |

## 数据模型

宿主已有一份工作区注册表：`$DSH_HOME/storages/workspace.json`

```json
"global": { "workspaceIds": ["<uuid>", ...] }        // 左侧栏顺序
"tables": { "workspaces": { "<uuid>": { "path": "E:\\ocr", "title": "ocr" } } }
```

插件只存「分组」和「项目→分组」的映射，键一律用宿主的工作区 UUID，**不存路径**（路径由宿主维护，
避免路径变更后分组失效）：

```json
{
  "schema": 1,
  "groups": [
    { "id": "g-7f3a", "name": "前端", "order": 0 },
    { "id": "g-9c11", "name": "爬虫", "order": 1 }
  ],
  "assignments": {
    "<workspace-uuid>": { "groupId": "g-7f3a", "order": 0 },
    "<workspace-uuid>": { "groupId": "g-9c11", "order": 0 }
  },
  "collapse": { "g-7f3a": false },
  "sidebar": "groups"
}
```

`sidebar` 是左侧栏模式：`groups`（默认，分组树接管）或 `native`（交回宿主自己的列表）。
面板里有按钮可以切换，profile 配置里的 `native` 优先级更高、不能被文件翻回来。

存储位置：`$DSH_HOME/storages/workspace-groups.json`（全局，跨 profile 共享）。

### 写入协议

前端不发全量状态，只发**动作**，宿主是唯一的写入者：

| 动作 | 语义 |
| --- | --- |
| `createGroup` / `renameGroup` / `deleteGroup` | 分组增删改（名字去空白、限长 60、拒绝空名） |
| `move` | 一次事务内「入组 + 在该组索引处插入 + 组内重新编号」 |
| `assign` | 只改归属，不改顺序（内部/脚本用） |
| `reorderGroup` / `reorderGroups` | 组内顺序、分组之间的顺序 |
| `setCollapsed` | 折叠状态 |

`move` 存在的理由：如果前端用「先 assign、再 reorder」两次请求拼一次拖动，中间态会被读出来，
并发时还会互相覆盖。所以把两步合成一个状态转移。

其余两条可靠性约定：

- **串行化**：宿主的读-改-写排进单条 Promise 链，两次重叠拖动不会丢掉前一次。
- **自愈**：状态文件不是合法 JSON 时，把它改名成 `<file>.corrupt-<时间戳>` 保留现场，然后以空状态继续服务；
  面板不会因为一个坏文件永久报错。

不变式：

- 每个 `assignments` 的 key 必须存在于宿主 `workspaceIds` 里；孤儿条目在读取时清理。
- 没有 `assignments` 条目的工作区自动落到「未分组」。
- 删除分组时，组内项目回到「未分组」（不删项目、不删会话）。
- 宿主侧的工作区顺序与分组内 `order` 冲突时，**分组内以 `order` 为准**。

## UI：两级方案

### 第一版（默认、稳）

插件在左侧栏注入自己的分组面板：

- 分组标题行：箭头折叠、名称、项目数、右键/更多菜单（重命名、删除、新建）
- 拖动项目进/出分组；组内拖动排序
- 「未分组」组固定存在、不可删除、排在最前
- 项目行点击 = 打开该项目（复用宿主工作区切换）

不改原生工作区列表。风险低，宿主升级不崩。

### 第二版（可选，视宿主契约）

把原生工作区列表整块替换为分组树。只有当宿主暴露了合法的覆盖入口时才做，且不为此牺牲第一版的稳定性。

## 非目标

- 不移动、不重命名磁盘上的目录
- 不给项目打标签、不做多归属、不做嵌套树
- 不接管会话列表的排序
- 不做跨设备同步

## 验收标准

1. `dsh plugin --profile dev add E:\dsh-team\workspace-groups` 成功，`dsh --profile dev` 启动无报错，左侧栏出现分组面板。
2. 新建分组、拖动两个项目入组后，重启进程分组结构仍在。
3. 不存在的项目 UUID（宿主里已删除的工作区）不会出现在面板里。
4. 全程 `workspace.json` 的 `path` 字段与磁盘目录未被修改。

## 验证现状

| 层 | 方式 | 结果 |
| --- | --- | --- |
| 数据层 | `node tests/groups-store.test.mjs` | 19 项通过 |
| 宿主路由 | `node tests/host-route.test.mjs` | 12 项通过（含坏文件自愈、并发串行化、move 事务、左侧栏模式） |
| 前端入口 | `node tests/client-module.test.mjs` | 8 项通过（含真组件渲染：分组/项目/会话、错误态、模式开关） |
| 组合 | `dsh --profile web --dump-config` | 插件进入启动层 |
| 运行时 | 真起 `web` profile | 启动无插件报错；`/plugins/dsh-workspace-groups/state` 返回 401（鉴权生效），未知路径 404 |

渲染测试用假 React 直接执行接管组件与面板组件，因此能抓到"组件写错但不报错"这类问题
（实际抓到过一个：投影工作区时丢了 `sessionIds`，接管视图将不显示任何会话）。

尚未验证：真实浏览器里的视觉与拖拽手感——需要重启桌面应用后人工确认。

## 接管机制

宿主把左侧栏工作区列表做成单占插槽 `sidebar.workspaces`，由 `@deepseek-ai/dsh-client-ui-workspace` 以默认
priority 0 注册。插槽实现允许**按 priority 遮蔽**（注册信息原文："register at a different priority to
shadow it (lowest renders)"），因此插件以 `priority: -1` 注册同一插槽即可替换显示，无需修改宿主源码。

代价：宿主那个组件里的「新增工作区、搜索、重命名/删除、归档/置顶」随组件一起被遮掉，尚未逐项接回。
