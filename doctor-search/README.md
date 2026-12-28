# 深圳市福田区妇幼保健院 · 医生排班查询页

零依赖独立离线网页，可按关键词搜索医生并查看官网公布的简介、擅长与出诊安排。

## 使用

直接双击 `index.html`；或运行 `node serve.js` 后浏览器打开 `http://localhost:8790`（可用 `PORT=xxxx` 改端口）。

- 关键词搜索：姓名 / 科室 / 职称 / 擅长 / 简介 / 出诊地点（空格分隔多词需同时命中）
- 科室筛选、只看官网有排班、大字模式、打印
- 卡片内「展开擅长 / 简介等详细资料」可看完整简介与学术成就
- 「健康160预约」直达该医生预约页；官网未公布排班的可点「官网详情」核对并前往健康160查实时号源

## 数据与更新

- 数据来源：`https://www.szftfy.cn/kszj/` 医院官网「科室专家」栏目公开信息
- `data/doctors.json`：合并后的医生快照；`data/doctors.js`：同一份数据的 JS 包装，供 `file://` 离线直接加载
- `data/raw/*.md`：21 个科室列表页原始快照；`data/raw/details/*.md`：医生详情页原始快照
- 抓取/解析工具（均零依赖 Node 原生）：
  - `node tools/parse-raw.js` 把科室列表页快照解析为 `data/doctors.json`
  - `node tools/parse-details.js <组名>` 把 `data/raw/details/<组名>-*.md` 解析为 `data/details/<组名>.json`
  - `node tools/build-data.js` 合并详情 → 更新 `data/doctors.json` 并生成 `data/doctors.js`

## 说明

1. 官网「出诊安排」是医院公布的静态排班，可能临时调整；实际出诊与号源以健康160及医院当日公告为准。
2. 本页是离线快照查询工具，仅供查询参考，不作为就诊依据。
