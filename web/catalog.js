export const dimensions = {
  style: '画风',
  scene: '场景',
  composition: '构图',
  light: '光色',
  mood: '氛围',
  story: '故事',
  motion: '动态',
}
export const formats = { image: '图片', loop: '循环动画', video: '短视频' }
export const levels = ['微调', '延伸', '变奏', '惊喜']
export const variationDirections = [
  '只改动一个未锁定的细节，其余内容保持原样',
  '在相同的地点和画风下，构思前后相邻的时刻或附近的新故事',
  '围绕原主题变换场景、构图与情节，协调相关的光线和动态',
  '大胆重构未锁定的部分，让新元素组成一个空间、光影和情节自洽的画面',
]
export const aspects = ['9:16', '16:9', '1:1', '3:4', '4:3', '4:5', '21:9', '9:20']
export const pair = (zh, en = '') => ({ zh, en })

function preset(id, title, colors, values, near) {
  const fields = Object.fromEntries(Object.keys(dimensions).map((key, i) => [key, pair(...values[i])]))
  return {
    id,
    title,
    colors: colors.split(' ').map((c) => '#' + c),
    fields,
    near: near.map((v) => pair(...v)),
  }
}

export const scenes = [
  preset('snow', '冬夜来信', '182f58 557d9d f5e4c0 ffc15b b84a34', [
    [
      '复古厚涂油画，屋顶和积雪上留着层叠的刮刀痕，细笔轻扫灯晕',
      'Vintage impasto oil painting with palette knife ridges on snowy roofs and fine brushwork around the lights',
    ],
    [
      '山坡上的圣诞小镇，石板路穿过面包店与松林，远处矗立着风车和钟楼',
      'A hillside Christmas village, a cobbled lane passing a bakery and fir trees towards a windmill and bell tower',
    ],
    [
      '微俯视，S 形引导线从画面底部通往远景，前中后景层层展开',
      'A slightly elevated view with an S-curve leading from the bottom through three distinct planes of depth',
    ],
    [
      '午夜蓝与琥珀金，暖光集中在窗边和沿途，阴影保留蓝紫色',
      'Midnight blue and amber gold, warm pools of light near the windows and along the path, blue-violet shadows',
    ],
    ['静谧、温暖，像一张珍藏多年的节日贺卡', 'Still and intimate, like a cherished vintage holiday card'],
    [
      '一只背着小邮袋的橘猫停在路边，红围巾上落了几片雪',
      'A ginger cat with a tiny mailbag pauses by the path, flecks of snow on its red scarf',
    ],
    ['细雪轻落，远处的风车缓慢转动', 'Fine snow falls and a distant windmill turns slowly'],
  ], [
    [
      '老邮局的木门半开，雪地里一行脚印延伸到红色邮筒前',
      'An old post office with its door ajar, footprints leading to a red postbox in the snow',
    ],
    [
      '松林尽头的圣诞集市，木摊上陈列着玻璃灯和手工玩具',
      'A Christmas market at the edge of the pines with glass lanterns and handmade toys',
    ],
  ]),
  preset('coast', '晴日航标', '085368 48b3c3 bbe2e1 f5cf54 e86336', [
    [
      '手绘水粉海报，剪纸般的块面上散落细密的丝网印刷颗粒',
      'A gouache travel poster with cut-paper shapes and fine screenprint grain',
    ],
    [
      '临海山崖上的白色灯塔，弯曲小径穿过野花，一直通向礁石',
      'A white lighthouse on a coastal cliff above a winding wildflower path and rocky shore',
    ],
    [
      '低机位，近景从画面两侧向中心收拢，视线越过主体落在地平线',
      'A low viewpoint with the foreground framing both sides and a horizon beyond the subject',
    ],
    [
      '明亮松石蓝与柠檬黄，清透的正午光线，阴影轻而短',
      'Bright turquoise and lemon yellow in clear midday light with short gentle shadows',
    ],
    ['清爽自在，带有初夏旅行出发时的期待', 'Open, breezy and full of anticipation for an early summer trip'],
    ['两艘小白帆一前一后驶向远方', 'Two small white sails head into the distance, one following the other'],
    ['花丛随海风起伏，水面细碎的亮斑轻轻闪动', 'Wildflowers sway in a sea breeze and glints ripple on water'],
  ], [
    [
      '岩石海湾里的小小帆船学校，木码头旁晾着一排救生衣',
      'A little sailing school in a rocky cove with life jackets drying by the wooden pier',
    ],
    [
      '海边旧书摊支起条纹遮阳伞，台阶下露出一角沙滩',
      'A seaside book stall under a striped parasol above steps leading to a sandy beach',
    ],
  ]),
  preset('canal', '灯影江南', '184354 36827e d9cfac f6a554 d94637', [
    [
      '江南水彩，湿画法晕开远景，用干笔刻画近处的瓦当与树枝',
      'Watercolour on cotton paper with wet washes in the distance and dry brush detail nearby',
    ],
    [
      '元宵节的江南水巷，白墙黛瓦沿着石拱桥错落排开，檐下挂满花灯',
      'A Jiangnan canal on Lantern Festival, white walls and black tiled roofs around a stone arch bridge hung with lanterns',
    ],
    [
      '高窗俯瞰，以蜿蜒的河道串联两岸，远处留白',
      'A high window view following a winding canal between two banks into soft negative space',
    ],
    [
      '青黛暮色衬托朱红灯火，暖金色倒影在水面拉长',
      'Vermilion lanterns against teal twilight with long warm gold reflections on water',
    ],
    ['温柔、团圆，远处热闹而近处安静', 'Tender reunion, distant festivities seen from a quiet corner'],
    [
      '一条载着兔子灯的乌篷船刚刚穿过桥洞',
      'A black-canopied boat carrying a rabbit lantern has just emerged under an arch',
    ],
    [
      '灯笼穗轻摆，水中灯影随涟漪散开又聚拢',
      'Lantern tassels sway as glowing reflections disperse and gather on ripples',
    ],
  ], [
    [
      '沿河的茶馆挑出一排纸灯笼，木窗敞向石桥',
      'A riverside tea house with paper lanterns and wooden windows opening onto a stone bridge',
    ],
    [
      '古镇码头铺着潮湿的石板，小贩正把最后一盏花灯挂上树梢',
      'A wet stone quay in an old town where a vendor hangs the last lantern on a branch',
    ],
  ]),
  preset('forest', '松林书屋', '173b31 57753d a6b85b f6ca6f b86b37', [
    [
      '手工羊毛毡微缩布景，纤维绒毛和细密缝线清晰可见，柔和的微距景深',
      'Handmade needle-felt miniature, visible wool fibres and precise stitches with a gentle macro depth of field',
    ],
    [
      '苔藓森林深处的木屋书店，蕨类围住台阶，石块铺成的小径跨过溪水',
      'A wooden bookshop deep in a mossy forest, with fern-lined steps and stepping stones across a brook',
    ],
    [
      '居中构图，前景形成天然画框，焦点落在中景的入口',
      'Central composition with a natural foreground frame and the entrance in the middle plane in focus',
    ],
    [
      '苔绿与蜜金，阳光从枝叶间斜穿而下，细节隐入柔和暗部',
      'Moss green and honey gold, oblique sunlight through leaves with softly shaded details',
    ],
    ['远离喧嚣，像偶然发现的秘密角落', 'Sheltered and curious, like stumbling on a secret hideaway'],
    [
      '半开的门边留着一摞旧书，书页里夹着一片红叶',
      'A stack of old books beside an ajar door, a red leaf tucked between the pages',
    ],
    ['细小的萤火虫忽明忽暗，叶影轻轻摆动', 'Tiny fireflies pulse as leaf shadows gently sway'],
  ], [
    [
      '大树根间的林中邮局，松果和信件整齐放在窗台上',
      'A woodland post office between great roots with pinecones and letters arranged on its sill',
    ],
    [
      '溪边的木工小铺，门前悬着风铃和一排手刻的飞鸟',
      'A woodworker’s shop by a brook with chimes and carved birds outside',
    ],
  ]),
  preset('train', '暮色列车', '263c65 78669b f1a294 fbd194 bf4530', [
    [
      '手绘动画背景，清晰的赛璐璐色块，云层边缘有柔和的透光感',
      'Hand-painted animation background with clean cel shading and soft light along the cloud edges',
    ],
    [
      '傍晚的海边铁路，一节红色电车沿堤岸转弯，远处积云高高升起',
      'A red local train rounding a coastal embankment beneath towering clouds at sunset',
    ],
    [
      '横向延伸的远景，主体偏下，天空占据大部分画面',
      'An expansive vista, main subject low in the frame beneath a wide open sky',
    ],
    [
      '桃粉晚霞渐变到淡紫色，边缘泛起橙色逆光',
      'Peach dusk fading to pale lavender with an orange rim of backlight',
    ],
    ['夏日将尽，安静中有一点离别的惆怅', 'A still late summer moment with a quiet sense of parting'],
    ['一位骑单车的旅人在道口停下，望着远处', 'A cyclist waits at the crossing and looks into the distance'],
    ['草梢在风中起伏，晚霞的倒影缓慢闪烁', 'Grass sways in the wind and sunset reflections shimmer slowly'],
  ], [
    [
      '临海的无人站台，斑驳的木椅上放着一顶草帽',
      'A deserted seaside platform with a straw hat on a weathered wooden bench',
    ],
    [
      '列车穿过一片稻田，远处山脚下零星分布着农舍',
      'A train runs through rice fields towards farmhouses beneath distant hills',
    ],
  ]),
  preset('city', '霓虹雨巷', '181737 51448d 008798 84dce8 ef5943', [
    [
      '复古像素艺术，有限色阶，轮廓利落，用细小像素群塑造反射',
      'Retro pixel art, a limited palette and crisp silhouettes, small pixel clusters forming reflections',
    ],
    [
      '雨夜的未来都市，高架铁路穿过密集的楼群，狭窄的小巷尽头有一间面馆',
      'A futuristic city in the rain, elevated rail between high rises and a noodle stall at the end of a narrow alley',
    ],
    [
      '斜向俯瞰，以对角线组织前后景，远处消失在薄雾中',
      'An oblique aerial view using diagonals to lead the eye into distant haze',
    ],
    [
      '青蓝霓虹与紫色暗部，雨后的路面映出一点橙红',
      'Cyan neon against purple shadows with orange-red accents on wet pavement',
    ],
    ['孤独而鲜活，城市在深夜依旧醒着', 'Solitary yet alive, a city still awake at midnight'],
    ['一个撑红伞的行人停在天桥中央', 'A lone walker with a vermilion umbrella pauses on a footbridge'],
    ['细雨斜落，霓虹倒影在水洼里闪烁', 'Fine rain drifts diagonally and neon shimmers in puddles'],
  ], [
    [
      '悬在楼顶的深夜花店，巨大的玻璃温室里透出柔光',
      'A rooftop flower shop glows inside a suspended glass greenhouse',
    ],
    [
      '无人驾驶的空中车站，层层叠叠的轨道穿过云雾',
      'An automated aerial station where stacked rails pierce the clouds',
    ],
  ]),
]

export const extra = {
  style: [
    pair(
      '多层立体剪纸，纸边透出背光，纸层间留着细窄的投影',
      'Layered paper cutouts, fine shadows between sheets and soft backlit edges',
    ),
    pair(
      '电影感胶片摄影，自然颗粒与克制的浅景深',
      'Cinematic analogue photograph, fine grain and restrained shallow depth of field',
    ),
  ],
  composition: [
    pair(
      '平视视角，主体位于右侧三分之一，左侧留出呼吸空间',
      'Eye level with the subject on the right third and breathing room to the left',
    ),
  ],
  light: [
    pair(
      '柔和的侧光勾勒主体边缘，暗部层次分明',
      'Soft side lighting traces the subject, with rich detail in shadows',
    ),
  ],
  mood: [pair('宁静梦幻，保留一点未知的悬念', 'Peaceful and dreamlike with a hint of mystery')],
  story: [
    pair(
      '一只白鸽在画面边缘落下，翅尖沾着微光',
      'A white dove lands at the edge of the frame, light catching its wing tips',
    ),
    pair('画面里不出现人，只留一封带红色火漆印的信', 'No people, just a single envelope sealed with red wax'),
    pair('一只围红围巾的橘猫好奇地抬起头', 'A ginger cat in a red scarf looks up curiously'),
  ],
  motion: [
    pair('细小的尘粒在空气中浮动，光影缓慢变化', 'Dust motes drift gently in the air as the light shifts'),
    pair('一小片柔和的光斑沿着背景缓慢滑过', 'A soft pool of light moves gently across the background'),
  ],
}
