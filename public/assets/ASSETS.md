# 素材来源

`community-sharing-day-v3.png` 是当前使用的 2268 × 756 像素街景。原图 `community-sharing-day-v2.png` 于 2026-12-09 使用内置 image-generator 分左右两幅续绘拼接。2026-12-19 使用内置 imagegen 局部修复徽章馆后方的花园，补全金黄树冠和树干，清除远处楼房旁的残叶。建筑位置、招牌留白和街道尺寸保持原样。微应用仅打包 v3。

人物由 `src/world.mjs` 中的 Canvas 绘制逻辑生成。Linux.do 主题标记用于非官方同人游戏。

`badge-museum.png`（448 × 560 透明 PNG）于 2026-12-09 基于新街景的色彩、光照与像素密度同步重绘并扣底提取透明通道：正视双层红砖浅石徽章馆、青铜绿瓦屋顶与黄铜护栏、金色月桂星章浮雕、二层留白砖墙与暖光拱窗、底层双开门与奖杯徽章展示橱窗。招牌文字由界面绘制。

`scene-light-mask.png`（1134 × 378 通道打包 RGBA 遮罩，约 35 KB）由 `scripts/build-light-masks.mjs` 从 `community-sharing-day-v3.png` 与 `badge-museum.png` 自动提取生成：R 通道为天空与远景遮罩，G 通道为暖色窗户/路灯/彩灯自发光遮罩，B 通道为服务器机柜 LED 与电脑屏幕冷光遮罩，A 通道编码建筑与路面分区 ID，供 `src/world-gl.mjs` 驱动 WebGL2 昼夜连续光影与经营状态亮灯。

`scene-geom-mask.png`（1134 × 378 通道打包 RGBA 几何贴图，约 360 KB）与 `scene-foreground.png`（1134 × 49 透明前景花坛带，约 78 KB）同由 `scripts/build-light-masks.mjs` 生成：`scene-geom-mask.png` 的 R/G 通道存放建筑宏观与砖瓦微起伏法线，B 通道存放高度/深度场，A 通道存放屋檐/遮阳篷/墙基环境光遮蔽（AO），供 `src/world-gl.mjs` 计算实时方向光体积感、高度场接触阴影、晨昏轮廓光、窗内景深视差与前景花坛横向视差。

`assets/avatars/neo.jpg`、`assets/avatars/smnet.jpg`、`assets/avatars/syokatu.jpg` 分别取自 Linux.do 管理团队页面（https://linux.do/about）中 Neo、神墨、诸葛亮的公开头像，于 2026-11-16 下载为 96×96 JPEG。头像版权归原作者所有，仅用于非官方同人游戏的角色展示，不用于商业用途；头像随微应用打包，运行时不请求外链。

`src/music.mjs` 的《小站午后》为本项目创作的 16 小节 D 大调合成配乐，76 BPM，通过 Web Audio 生成，不包含第三方录音或外部音源。音乐默认关闭，由玩家点击开启。
