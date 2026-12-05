/* DeepSeek-Zero — 自训练/学习型实验版（policy prior + 根候选重排原型）
   ⚠ 实验快照：当前对 CC 表现不稳定，未接入正式页面菜单。
   正式手调版见 DeepSeek-Quad.js / src/shared/ai-a-simple.js。 */
/* ============================================================================
   简单攻击型 AI-A（「一井四消」策略）
   ----------------------------------------------------------------------------
   这是给实验室页 AI-A 用的一套**独立、干净**的规划器，替代原来 300+ 全局开关、
   多预设叠加的调参式规划路径。全部逻辑 ≈400 行，没有任何可调全局开关。

   一句话策略：
     留一口井（宽度 1 列、深度 4 行），把其它列铺平；等 I 块来了竖着放进井里
     → 四消 = 4 行攻击 + B2B 1 行 = 5 行攻击；对手送来的垃圾波缺口列天然就是井，
     优先拿它做四消（免费深度）。I 没到位时把 I 存进 HOLD 等井深够了再用。

   两个模式（每块按盘面自动切换）：
     ATTACK：没有「被埋的洞」→ 维护井、把底部 4 行（除井列）铺满，攒四消；
     DIG   ：有被埋的洞 / 堆太高（maxH≥16 或 洞≥3 或 12 行以上且有洞）→ 优先填洞、消行降压。
   注意：不再有 PANIC「只许消行」模式——纯消行可能反而挖不开洞，高堆统一交给 DIG 评估。
   单人（六三堆叠）不用本文件：实验室「单人」走经典规划器的 6-3 井位打法。

   搜索：
     1) 从生成位 BFS 枚举所有可达的「静止姿态」（left/right/cw/ccw/soft 全部动作，
        含踢墙；T 块额外区分最后一步是不是旋转，保住 T-Spin 判定链路）；
     2) 当前块 + HOLD 分支（把当前块存进 HOLD、改打换出来的那块）为根候选；
     3) 再往下看 1 块（beam 宽度 8），用「本块攻击 + 两块后的局面」选根动作。

   评估（1 行攻击 = 100 分）：
     + 攻击（用引擎 attackLines 原口径：四消/T-Spin/B2B/combo/全消）
     + 井深/四消进度：底部连续「只缺井列这一格」的行数、底部 4 行已填格数
     - 洞、洞被埋深度、高度、表面崎岖、超过危险高度
     - 非四消地占用井列、消 1~3 行（会断 B2B）
     + 井深不够时把 I 存进 HOLD

   依赖（引擎全局，页面和 Worker 沙箱里都有）：
     TOT, COLS, BUF, SPAWN_UP, SHAPES, occupied, kickTable, attackLines, sfxComboAttack
   对外：window.aiASimplePlan(state) → 动作数组（末尾一定是 "hard"）
   搜索：BFS 会枚举「软降 + 横移/旋转进入屋檐/凹槽」的可达软降落点（不只出生列硬降 ghost），
   每个可达静止落位都会作为候选；能硬降到底的落点仍优先给最短计划。
   ============================================================================ */
(function () {
  "use strict";

  /* ---------------------------------------------------------------- 常量 */
  var DEPTH = 3;          /* 含当前块共看几块（2026-12-04 深搜升级：depth3 自对弈攻击 +65%，规划中位 ~147ms） */
  var BEAM = 8;           /* 每层保留几条路线 */
  var EXPAND2 = 24;       /* 第 2 层最多展开根层前 N 个候选（控耗时） */
  var W_ATK = 100;

  var LEARNED_RERANK = 0;
  var LR_MEAN = [0.46512767220902396,0.1836055027711731,0.1836055027711731,0.37987678147268533,0.20050079176564406,0.27037806809184467,0.21372893479526903,0.3589568487727572,0.12424782264450003,0.17042755344417715,0.053718824228029954,0.010763064133016626,0.0001979414093428345,0.0029691211401425177,0.31898258115597783,0.17705859065716548,0.1622129849564529,0.6287608867775138,0.06086698337292162,0.08715607680126683,0.49986638954869156,0.0754404196357878,0.05401326207442597,0.023555027711797308,0.11520190023752969,0.07887965162311955,0.17705859065716548,0.18081947743467933,0.18933095803642122,0.12401029295328583,0.1346991290577989,0.09619952494061758,0.05027711797307997,0.1622129849564529,0.21367775138558986,0.21862628661916073,0.11787410926365796,0.141132224861441];
  var LR_STD = [0.15781008112461323,0.1544172606074951,0.1544172606074951,0.1704443425597456,0.07988230281740168,0.18662315578281047,0.08105805076359099,0.22489317539462161,0.11728119038440839,0.20940943450525773,0.09847581008640492,0.07626410074019473,0.014067772692977825,0.05440868919389908,0.4660822825157653,0.38171828110749273,0.3686460802286489,0.4831362479014501,0.23908616377363956,0.18938288038443865,0.16552578229001502,0.11475560114488546,0.10288772054373181,0.15165812995449665,0.319265441943192,0.26955083413511294,0.38171828110749273,0.38486854121234604,0.3917712934423031,0.3295932951303944,0.3414019239677431,0.2948646746251857,0.21851619935695782,0.3686460802286489,0.40990190283573286,0.413314448596115,0.32245899526756994,0.34815789516697054];
  var LR_W1 = [[0.002501948523646223,-0.9722265117620544,0.32859624372518537,-0.32468610506663786,0.2743785891404091,-0.41137625501336444,0.5295207098923173,0.03840478679175169,0.16807017090677978,-0.18606710573738702,0.19102141518906315,0.18745822432626788,0.29775962888783164,-0.16934254389146644,-0.15930307597644305,0.1281906278491586],[0.12401563705849675,-0.10492432706327476,-0.1352542626623054,0.0248581576085912,-0.11265999296783952,-0.14063454583024693,-0.17809501500653707,0.020043386171094732,-0.389326262942886,0.11553042727804609,-0.2936841061244001,-0.3650417979465094,-0.30063951508099074,0.19377240976705631,-0.033193858240760314,-0.2111371840536376],[0.12401563705849675,-0.10492432706327476,-0.1352542626623054,0.0248581576085912,-0.11265999296783952,-0.14063454583024693,-0.17809501500653707,0.020043386171094732,-0.389326262942886,0.11553042727804609,-0.2936841061244001,-0.3650417979465094,-0.3006395150809906,0.19377240976705631,-0.033193858240760314,-0.2111371840536376],[0.20473507007344463,0.20915680456513686,-0.08873220018369375,-0.03929222596377732,0.09378056276102528,0.17172476044991275,0.2549112088404958,-0.4508387272914566,-0.03985484940919395,-0.465518751297012,0.1327200083111234,-0.2948571311621738,0.8369867840348268,-0.1743058577736563,0.21478140584441446,-0.1855685427535156],[0.20101791922948958,0.38356333128380043,-0.5544711190743702,-0.25799621747200907,0.29922836666470315,0.08095986254565915,0.0785918282118506,-0.2200747473089493,0.10408133871571791,-0.19082235013491486,-0.3204400944303859,-0.7153952190427825,-0.6095552187583569,-0.11250429629072885,-0.22513118045576255,-0.5464142757507244],[0.09174691444176905,0.11219902721961796,-0.31017368848930377,-0.7014610805751628,0.5334860994592281,-0.0375941802771294,-0.27980283955446333,-0.6237726517963257,-0.17002268782903723,-0.45652432881852184,0.0015194459024716906,-0.27800814819083863,-0.21257545981485498,-0.04674436590222823,0.46348227807548414,0.35316072277199967],[0.24826432492691403,-0.15610572533134703,-0.38164386255689775,-0.7625100535983115,0.3848786101393812,0.6146558344932965,0.4188414904931866,-0.1997659929379747,0.45017320739805067,-0.04028759457417262,0.31982300191297425,-0.20704900664297382,-0.0064067925815956,0.8347777216258501,-0.31564433754481963,0.13253156194226362],[-0.5300937319644031,-0.34111197704468177,0.23146918527162444,0.12000118331603407,-0.3897722501376462,-0.5750862596371296,-0.17166005382716432,0.0357302016308282,-0.4467897290459634,0.2987599956596489,0.4472295944615145,0.2252208368496214,-0.13139380792198696,0.14646812145838928,0.08535880771325921,-0.23613194191739442],[0.5514436786822293,-0.3697595962379516,-0.2980414105218155,-0.388456802924234,0.3222848986298111,0.07971539555615373,-0.2960607513194915,-0.21888276877695748,0.7502756107091323,0.8258988077860592,-0.49389339884018346,0.3765628966927499,-0.21956501261074668,0.4857818194478092,-0.4556155602288185,-0.04193797578673379],[0.3155724961874768,0.6628160298753237,-1.5126558427071766,-0.058659270312158174,0.06920109006660176,0.29599634285709875,-1.049603716694734,-0.0345441348032834,0.16687845402837148,1.0880701546923863,-0.9161284483554839,-0.8300330467028869,-0.619600696062747,0.8906853160051981,-0.3716415451419172,-0.7251624416836167],[0.4521020261499699,-0.029619179932951437,-0.26228701755780764,-0.17665975073654583,0.1744560285288794,-0.5122249068712162,-0.22763124597979978,-0.9408869710785195,1.3357448401543512,0.272979754705507,-0.6698041758037596,0.4296074436258188,-0.3483893565973068,0.2955401492404142,0.2637422640532182,0.9189880626646778],[0.1184688467642986,-0.1027675027859197,0.00721570839895168,0.023567779696031035,-0.30431316391493696,-0.2969659370163591,-0.043886193549895765,-0.2714615017266146,-0.3523470112293906,0.0833301618080141,-0.07055434504811404,0.24569851645527904,-0.9898918075371259,-0.08056363196169905,0.14866993058822983,-0.22035741755607413],[0.008205890671661416,0.03141897338105998,-0.04448598604944599,0.0039129981216100415,0.004164408607629751,0.0026673531751731138,-0.020260784393304393,-0.0023155193034975347,0.005074095815284107,0.0330040267580883,0.03179738648579403,0.016303085233975993,0.006380071910664758,0.02879702790779662,-0.015592603028248489,0.007983109332675112],[-0.09957064017673302,-0.17909422131518007,-0.016110640620561938,0.14043408973588004,-0.0012157566377450225,-0.037712837396879764,0.32881278101265093,0.18050088178781024,-0.0013890248107364177,0.00004055108684654818,-0.2071534427872016,0.0070148643399963505,0.015500098955533679,-0.05216190788642883,-0.005550441500941616,-0.23113189629017306],[-0.030686094076121138,0.12891480361929156,-0.14120173574417,0.04220694435259026,-0.16855365644074805,-0.09607888086901371,0.13068196606304805,0.4128639740681096,-0.048464548381693145,0.08600432176864996,0.042666208661406024,-0.017835835049373392,0.005082499420934571,0.3730990758618109,-0.2887564246777576,-0.10382736234600363],[-0.22250226705851162,0.029991313285381536,-0.013179415760578083,-0.32424821060661224,0.10337228254991432,-0.0245599042484663,-0.10589769514868459,0.11906827451381378,0.07170747116927197,-0.1979192173969267,0.025783970642461625,0.2585970200376151,0.06356527349165854,0.2698843133256619,-0.36054339783435513,-0.26570227659431994],[0.13084990619938902,-0.1363221038375114,-0.154331395438637,-0.24684286014765427,0.09262410326284433,-0.15424023431624032,-0.01189172494321098,-0.17005731584758663,0.12281858502125267,0.03886799226445971,-0.2790125224825762,-0.032898336871451696,0.09588417568770627,-0.24981007599359417,-0.07196699196526841,-0.20518942341716429],[-0.9019098926932614,-0.21638097036815565,-0.29793400343462195,0.11950464322646863,-0.26484243094172083,0.6040995181883203,0.3945740892760148,-0.09611634833168754,-0.05440284311549636,0.1927403398019704,0.46760107482004726,-0.56888624854427,0.038340748104682645,0.26405261646344785,-0.34214170256571064,-0.1393425890059384],[-0.09541590995352144,0.03114710075692639,-0.2812236498068123,0.15777118258947037,-0.13806761421283895,-0.1540583576136176,-0.1871167158515389,0.3474919370329477,0.039275255227987936,-0.15090093309756558,-0.05494288336925958,-0.4141645919081695,0.26430299254698864,-0.010351417389729455,-0.3628393673942927,0.053516563224119934],[-0.4035380602443106,0.5016609889519746,0.07486759287276173,0.09663267161116512,0.5304877771228252,0.6685811826607022,-0.2495796213867555,0.3327158778454835,0.05033541611726695,0.28237950235831066,-0.3948349783679193,-0.35545739669867993,0.02358499182495136,0.22720672381822898,0.11392077065537821,-0.1367504692339982],[-0.20313993092137303,-0.7205719475806122,0.34711330897259496,-0.2754543920130182,0.5101167911525476,-0.06209623726340311,0.3711247149568736,0.22583561172031374,0.17208371165925743,-0.052757157248709906,0.02599024698330776,0.012795395984859488,0.3349302515153561,-0.05466710292162404,-0.09715039860553443,0.05076988184001716],[-0.583358731290996,-0.45362755185508885,0.1157716713354776,0.5501953760888865,0.17135404986333777,0.01817817677077287,0.10633322346152273,-0.3299165270487733,-0.16685387284706285,0.33788293357695187,0.20108631915934075,0.09163141947343971,-0.4538875940450177,0.06589964477194797,-0.6950841659956443,0.34459517991135613],[0.8007230573224794,0.6572192206134627,0.21500380539722458,0.11097277057668724,0.4027233070815444,-0.2954644419380188,0.04124147711220937,0.0009327227264954866,-0.030530552112990515,0.01081631380035048,0.09691406973739813,-0.002224895276679989,0.629971008605827,0.03174838849236074,-0.07097245566321779,0.019310139879459814],[-0.42307879476854277,-0.13991100225332173,-0.008268942925878464,-0.08837356099814472,0.45431207013227803,0.013074954355469362,-0.15378113225857673,0.5287235489607883,0.09551275468988678,0.1486176395658443,0.246423574323545,-0.3488507858002059,0.024472082077294913,0.10874798657848565,0.19309779846161426,-0.09740741802157767],[0.10194050050170374,0.17251660141996786,0.286484933329065,-0.3836611215944729,-0.08061044013937374,-0.15775134112901726,-0.24874310196780788,0.3386456225187058,0.00616686840887751,0.05675098108351504,0.1028513644008372,-0.35734947448977167,-0.18566155427757502,0.2184603250626543,0.44174170974193105,0.37921631738761896],[-0.09933321846997475,-0.034369875999997745,-0.31965149754617567,0.12018580795261972,0.013880633397298926,-0.23504719111240951,0.04122215853639136,-0.3140817995299933,-0.1800904284189618,-0.07923507089738462,-0.20555210381694003,0.20741036575126098,0.20206800427315497,-0.26456866599382506,0.4142272224823472,0.07799694648149473],[-0.22250226705851162,0.029991313285381536,-0.013179415760578083,-0.32424821060661224,0.10337228254991432,-0.0245599042484663,-0.10589769514868459,0.11906827451381378,0.07170747116927197,-0.1979192173969267,0.025783970642461625,0.2585970200376151,0.06356527349165854,0.2698843133256619,-0.36054339783435513,-0.26570227659431994],[0.05020738824377214,0.4170550907233883,0.009147022938361666,0.30999526669096,0.024453522535611436,-0.11131080493769925,0.20134401484545286,-0.21989454715922693,0.030338242366484077,0.24452683767748057,0.18478336589616018,0.10185828379664745,-0.40163582363996175,-0.6706089845915592,0.3668870428836235,-0.5067913921109569],[0.16539052334052495,-0.2071428667820509,-0.30874040808956554,0.07034365900357575,-0.14672747789224486,-0.037494670118847474,0.023267478288494795,0.029066886388437144,0.19548155583491794,0.2358491292789557,0.13026304741518988,-0.058413347680337686,0.19793418938409416,-0.02532938320398303,-0.4786458489767422,0.2767334384497705],[-0.3869415251658928,-0.14457082055417342,0.17380582081733265,0.08232591519013237,0.04248356571953206,0.64331962290184,0.0007325857875393426,-0.1654155541891588,-0.13822804918682424,0.020671291807518546,-0.1728308478272718,-0.33567070428480245,0.027267843273926395,-0.05639957738399828,0.10043233862448153,-0.08883684717915352],[0.3128330527532026,-0.13485680806842448,-0.002797375644873013,0.1335772005869185,0.004033561164606023,-0.018920957630304405,0.09917437437915001,0.16671029092321832,0.024265862730084437,-0.26612668228292585,-0.017894759200743682,0.18277925322226443,0.08392237103425594,0.5200782713851635,-0.3612662340800088,0.21383654666369314],[-0.2415004689836693,-0.21339678481002514,0.2962208751719329,-0.043913916050692545,-0.015747344050556798,-0.09605895820393857,-0.18213590198398505,-0.16985462170091242,-0.041156348578778104,-0.37894983199225374,0.27843281776780565,0.2389456426594817,-0.638262661930372,0.3354066599807315,0.18417297456089496,0.026842052815258692],[0.005994438355090964,-0.06184417854323891,0.34719206713043255,0.029175459735639744,-0.08083937246040895,0.17177285958127084,-0.1882558836342693,-0.41774046101661555,-0.22668335877526147,-0.059330580937860165,-0.1311422522412283,0.028796243881221734,-0.022103196060517312,-0.10801563984320205,-0.15923225452290002,-0.0943437754654371],[0.13084990619938902,-0.1363221038375114,-0.154331395438637,-0.24684286014765427,0.09262410326284433,-0.15424023431624032,-0.01189172494321098,-0.17005731584758663,0.12281858502125267,0.03886799226445971,-0.2790125224825762,-0.032898336871451696,0.09588417568770795,-0.24981007599359417,-0.07196699196526841,-0.20518942341716429],[0.10923706032416622,0.02907887137359426,-0.34380116425848267,0.3204828549042701,0.021651921060232122,-0.18621099153111817,-0.21612386329136762,0.07347101637865586,-0.01168341681068466,0.027076297555831057,0.04865337950605078,0.24052066110273032,0.31124276622565666,0.2221297147878836,-0.018558537574364115,-0.30308475420926456],[-0.3774389666072822,0.3572621932439989,-0.013732233414593889,-0.38806155414998666,0.1378004008895912,0.5179960875122314,0.1543384369169616,-0.19002725784995492,0.18997551988036102,0.17186216649829722,0.1531423826463992,-0.22591679524435365,-0.11431620228293751,-0.4628757920584797,0.17840597319471344,0.15682653147728273],[-0.00819235637948704,-0.027878764538810066,-0.0800913869992465,0.05143087163849119,-0.210490624881192,0.04623995005899099,0.3564261102831141,0.2518364418745566,-0.17886852952417479,0.3355494038914804,-0.11194039006347316,-0.12255397703446698,0.31218362930795673,0.40533632570372113,0.02781533894121557,-0.0461212906780484],[0.38756762965982766,0.024990748683980615,0.0831591604542348,0.2808369130530799,-0.04358624890539946,-0.24938397960499464,-0.028579072514698732,0.5190907224871812,0.09094260060162537,-0.1542547284211637,-0.0009274354479786406,-0.11762492636748136,-0.12053345721034663,-0.06794553887040398,-0.13978230293731314,0.41931897232382737]];
  var LR_B1 = [0.7779036620796128,-1.5504537558000124,-0.6589079545316469,0.5257650554681131,-2.458700512286862,-0.519425703113328,1.392825986034047,1.4172777294913514,-1.7330774371377282,-0.5750579466668981,0.31796658849540393,-1.4107288737377737,-0.36223575627647364,0.49191407358220457,0.6140096206431855,-0.009346956092854462];
  var LR_W2 = [-0.7611223158048034,-1.0588096506271183,0.8980548559904176,0.5374106420897315,-0.8954713475058058,-0.7045016117437355,0.9467857483181992,0.7198186114807508,-1.2320118224113596,-0.8451702697766151,0.701784865862952,0.7649172943617841,1.2431320637644752,-0.7279265467394483,0.7428551570525681,0.6793940032942721];
  var LR_B2 = 0;
  function lrTSlots(h){
    var t1=0,pit=0;
    for(var c=1;c<COLS-1;c++){ var L=h[c-1],C=h[c],R=h[c+1]; if(L<=C||R<=C) continue; var Y=Math.min(L,R); if(C>=Y) continue; var ok=true; for(var i=0;i<COLS;i++){ if(i===c||i===c-1||i===c+1) continue; if(h[i]<Y){ok=false;break;} } if(!ok) continue; if(L<Y&&R<Y) continue; t1++; if(((L>Y)?1:0)+((R>Y)?1:0)===1) pit++; }
    return {t1:t1,pit:pit};
  }
  function lrStats(grid){
    var h=[], holes=0, covered=0;
    for(var c=0;c<COLS;c++){
      var seen=false,colH=0;
      for(var r=0;r<TOT;r++){
        if(grid[r][c]){ if(!seen){seen=true;colH=TOT-r;} }
        else if(seen){ holes++; var ab=false; for(var rr=r-1;rr>=0;rr--) if(grid[rr][c]){ab=true;break;} if(ab) covered++; }
      }
      h.push(colH);
    }
    var maxH=0,bump=0;
    for(var c2=0;c2<COLS;c2++){ if(h[c2]>maxH) maxH=h[c2]; if(c2>0) bump += Math.abs(h[c2]-h[c2-1]); }
    var rowTrans=0;
    for(var r2=0;r2<TOT;r2++) for(var c3=0;c3<COLS-1;c3++) if(!!grid[r2][c3]!==!!grid[r2][c3+1]) rowTrans++;
    var wells=0;
    for(var c4=0;c4<COLS;c4++){ var L=c4===0?99:h[c4-1], R=c4===COLS-1?99:h[c4+1]; var d=Math.min(L,R)-h[c4]; if(d>0) wells+=d; }
    var mean=h.reduce(function(a,b){return a+b;},0)/COLS, std=0;
    for(var c5=0;c5<COLS;c5++) std += (h[c5]-mean)*(h[c5]-mean);
    std=Math.sqrt(std/COLS);
    return {h:h,holes:holes,covered:covered,cover:covered,maxH:maxH,bump:bump,rowTrans:rowTrans,wells:wells,std:std};
  }
  function lrFeatures(state, root, beforeStats){
    var grid=root.first.grid, st=lrStats(grid), colH=st.h, maxWell=0;
    for(var c=0;c<COLS;c++){ var L=c===0?99:colH[c-1], R=c===COLS-1?99:colH[c+1]; maxWell=Math.max(maxWell,Math.min(L,R)-colH[c]); }
    var ts=lrTSlots(colH), lines=root.first.lines|0, spin=root.first.spin, candType=root.learnType||state.cur.type, occWell=0;
    try{ var cs=occupied(candType, root.first.cell.rot, root.first.cell.x, root.first.cell.y); for(var ci=0;ci<cs.length;ci++){ var x=cs[ci][0],y=cs[ci][1]; if(y<0||y>=TOT||x<0||x>=COLS) continue; var ll=x===0?99:colH[x-1], rr=x===COLS-1?99:colH[x+1]; if(Math.min(ll,rr)-colH[x]>=2){occWell=1;break;} } }catch(e){}
    var b=beforeStats;
    var f=[ st.maxH/20, st.holes/20, st.covered/20, st.bump/40, st.rowTrans/100, st.wells/20, st.std/10, maxWell/10, (st.maxH-b.maxH)/10, (st.holes-b.holes)/10, (st.bump-b.bump)/40, lines/4, (spin&&spin.spin)?1:0, lines>=4?1:0, root.learnHold?1:0, state.cur.type==="T"?1:0, candType==="T"?1:0, ((state.next||[]).indexOf("T")>=0)?1:0, state.hold==="T"?1:0, (state.garbage|0)>0?Math.min(1,(state.garbage|0)/8):0, Math.min(1,st.maxH/20+(state.garbage|0)/20), ts.t1/4, ts.pit/4, occWell ];
    var T7=["I","O","T","L","J","S","Z"]; for(var a=0;a<7;a++) f.push(state.cur.type===T7[a]?1:0); for(var b2=0;b2<7;b2++) f.push(candType===T7[b2]?1:0);
    return f;
  }
  function lrScore(state, root, beforeStats){
    var f=lrFeatures(state,root,beforeStats), score=LR_B2;
    for(var i=0;i<LR_W2.length;i++){ var a=LR_B1[i]; for(var j=0;j<f.length;j++) a += ((f[j]-LR_MEAN[j])/LR_STD[j]) * LR_W1[j][i]; score += Math.tanh(a) * LR_W2[i]; }
    return score;
  }
        /* 每 1 行攻击 */
  var W_HOLE = 48;        /* 对局模式每个洞格的罚分（2026-12-03 离线调参：72→48，见 docs/bot-opt-20261203.md） */
  var W_COVER = 2;        /* 每层覆盖（洞被埋深度合计） */
  var W_RUN = 16;         /* 「只缺井列」的连续行数（上限 4）每行 */
  var W_FILL = 12;        /* 底部 4 行（除井列）每填 1 格 */
  var W_OCC_WELL = 2600;  /* 非四消地占用井列 */
  var W_BREAK_B2B = 0;    /* 普通消行（断 B2B）的额外罚分：0 = 放开，允许打 Combo 增加攻击；四消仍靠攻击值优先 */
  var W_TS_SINGLE_BAD = 400;   /* 会堵洞/占井/增加覆盖的 TSS/Mini 额外罚分 */
  var W_TS_SINGLE_CLEAN = 0;   /* 干净的 TSS/Mini（不新造洞、不占井、不增加覆盖）不额外罚：TSS 也有不堵洞的解法 */
  var W_DIG_LINE = 60;    /* DIG 模式每消 1 行 */
  var W_GARBAGE_LINE = 160; /* 有垃圾待受时每消 1 行的额外奖励（挖/抵消，按待受量最多 ×3） */
  var W_HOLD_I = 600;     /* 井深不够时把 I 存进 HOLD */
  var W_HOLD_I_QUAD = 10;  /* 存 I 后，换出来的块落点若能让「换回 I」立即四消**且清掉垃圾行**，给该落点的额外奖励（只影响同一 hold 分支内的选择） */
  var W_BUMP = 1;         /* 表面崎岖度 */
  var W_DEAD_H = 55;      /* maxH > 15 后每行罚分 */
  var W_HEIGHT_CLEAR = 0; /* 高堆时「消行降压」的额外奖励/行（软 PANIC：只加奖励，不强制）；0=关 */
  var W_HIGH_RISK = 420;  /* maxH ≥ 16 后每行罚分 */
  var DANGER_H = 15;
  var HIGH_DANGER_H = 16;
  var MAX_H = 19;         /* 落完这么高直接排除 */
  var DIG_HOLES = 3;      /* 洞 ≥ 这个数切 DIG */
  var DIG_HIGH_H = 12;
  var DIG_HIGH_HOLES = 2;
  var HOLD_PENALTY = 6;
  /* 对战 BOT 的「挖掘搜索」思考预算：页面可传 state.thinkMs（或设 window.__battleBotThinkMs）。
     ⚠ 预算按确定性单位（展开数/层数）折算，不用墙钟 —— 同预算结果可复现。
     thinkMs 越大 → 允许搜的挖掘层数越深、beam 越宽。 */
  var DIG_THINK_DEFAULT = 20;
  /* 挖掘救援只用于「有垃圾」的局面：无垃圾/无垃圾残留时，自造洞交给普通 DIG 评估，
     否则会为了挖自造洞把堆越挖越高（无压力堆死的主因）。0=旧行为（任何 DIG 局面都启用）。 */
  var DIG_RESCUE_GARBAGE_ONLY = 1;
  var digLast = { used: 0, depth: 0, solved: false, expands: 0, firstHoles: -1 };

  /* ---------------------------------------------------------------- 几何 */
  function fits(grid, type, rot, x, y) {
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (c < 0 || c >= COLS || r >= TOT) return false;
      if (r >= 0 && grid[r][c]) return false;
    }
    return true;
  }
  function cloneGrid(g) {
    var o = [];
    for (var r = 0; r < TOT; r++) o.push(g[r].slice());
    return o;
  }
  function fitsSpawn(grid, type, rot, x, y) {
    if (!fits(grid, type, rot, x, y)) return false;
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) if (cells[i][1] < 0) return false;
    return true;
  }
  /* 换牌后那块的实际生成姿态（engine.findSpawn 同口径：标准位被占时向上抬） */
  function spawnPose(grid, type) {
    var x0 = type === "O" ? 4 : 3;
    for (var up = 0; up <= SPAWN_UP; up++) {
      var y0 = BUF - up;
      if (fitsSpawn(grid, type, 0, x0, y0)) return { rot: 0, x: x0, y: y0 };
    }
    return { rot: 0, x: x0, y: BUF };
  }

  /* 放一块 + 消行（不修改原盘面）。返回 {grid, lines, spin, perfect, cells} */
  function simPlace(grid, type, rot, x, y, lastRot, lastKick) {
    var g = cloneGrid(grid);
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (r >= 0 && r < TOT && c >= 0 && c < COLS) g[r][c] = type;
    }
    /* T-Spin 判定：与 engine.detectSpin 完全同口径（中心 4 斜角 ≥3 + mini 规则） */
    var spin = { spin: false, mini: false };
    if (type === "T" && lastRot) {
      var cr = y + 1, cc = x + 1;
      var corners = [[cr - 1, cc - 1], [cr - 1, cc + 1], [cr + 1, cc - 1], [cr + 1, cc + 1]];
      function cst(rr, col) {
        if (col < 0 || col >= COLS || rr >= TOT) return 1;
        if (rr < 0) return 0;
        return grid[rr][col] ? 1 : 0;
      }
      var filled = 0;
      for (var q = 0; q < 4; q++) filled += cst(corners[q][0], corners[q][1]);
      if (filled >= 3) {
        var fidx;
        if (rot === 0) fidx = [0, 1];
        else if (rot === 1) fidx = [1, 3];
        else if (rot === 2) fidx = [2, 3];
        else fidx = [0, 2];
        var fb = cst(corners[fidx[0]][0], corners[fidx[0]][1]) && cst(corners[fidx[1]][0], corners[fidx[1]][1]);
        spin = { spin: true, mini: lastKick === 4 ? false : !fb };
      }
    }
    var full = [], skip = {};
    for (var r2 = 0; r2 < TOT; r2++) {
      var s = true;
      for (var c2 = 0; c2 < COLS; c2++) if (!g[r2][c2]) { s = false; break; }
      if (s) { full.push(r2); skip[r2] = 1; }
    }
    var lines = full.length, perfect = false;
    if (lines > 0) {
      perfect = true;
      for (var r3 = 0; r3 < TOT && perfect; r3++) {
        if (skip[r3]) continue;
        for (var c3 = 0; c3 < COLS; c3++) if (g[r3][c3]) { perfect = false; break; }
      }
      var keep = [];
      for (var r4 = 0; r4 < TOT; r4++) if (!skip[r4]) keep.push(g[r4]);
      while (keep.length < TOT) keep.unshift(new Array(COLS).fill(null));
      g = keep;
    }
    return { grid: g, lines: lines, spin: spin, perfect: perfect, cells: cells };
  }

  function gridHasGarbage(g) {
    for (var r = 0; r < TOT; r++) {
      var row = g[r];
      for (var c = 0; c < COLS; c++) if (row[c] === "G") return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- 盘面特征 */
  function boardStats(g) {
    var h = [], holes = 0, cover = 0;
    for (var c = 0; c < COLS; c++) {
      var seen = false, colH = 0;
      for (var r = 0; r < TOT; r++) {
        if (g[r][c]) { if (!seen) { seen = true; colH = TOT - r; } }
        else if (seen) holes++;
      }
      h.push(colH);
    }
    for (var c2 = 0; c2 < COLS; c2++) {
      var cnt = 0;
      for (var r2 = 0; r2 < TOT; r2++) {
        if (g[r2][c2]) cnt++;
        else if (cnt > 0) cover += cnt;
      }
    }
    var maxH = 0, bump = 0;
    for (var c4 = 0; c4 < COLS; c4++) {
      if (h[c4] > maxH) maxH = h[c4];
      if (c4 > 0) bump += Math.abs(h[c4] - h[c4 - 1]);
    }
    return { h: h, holes: holes, cover: cover, maxH: maxH, bump: bump };
  }

  /* 四消进度 1：从底部往上连续「只缺 W 这一格」的行数（=4 就是现成四消） */
  function missRun(grid, W) {
    var run = 0;
    for (var r = TOT - 1; r >= 0; r--) {
      var ec = -1, n = 0;
      for (var c = 0; c < COLS; c++) if (!grid[r][c]) { n++; ec = c; }
      if (n === 1 && ec === W) run++; else break;
    }
    return run;
  }
  /* 四消进度 2：底部 4 行除井列外已填格数（最多 36） */
  function fillTarget(grid, W) {
    var filled = 0, last = TOT - 4;
    for (var r = TOT - 1; r >= last; r--) {
      for (var c = 0; c < COLS; c++) {
        if (c === W) continue;
        if (grid[r][c]) filled++;
      }
    }
    return filled;
  }

  /* ---------------------------------------------------------------- 井列 / 模式 */
  function ctxOf(grid) {
    var stats = boardStats(grid);
    var runs = new Array(COLS);
    for (var c0 = 0; c0 < COLS; c0++) runs[c0] = missRun(grid, c0);
    /* 井列 = 当前「只缺这一格」的连续行数最多的**完全空的列**。
       ⚠ 必须是完全空的列（h=0）：如果一列已经有块（哪怕只有 1 格、或者上方架了桥/有洞），
       它就不能当井 —— I 会被上面的块挡住、落不到底、清不了下面那些「只缺这一格」的行；
       如果还把它当井去避让（occWell），这些行永远清不掉，只能越堆越高（实测 seed4 死亡局
       有 314 个块把一根 11 格高的列当井在避让）。没有空列时进 DIG 修复，而不是继续当井。 */
    var W = -1, bestScore = -1e9;
    for (var c = 0; c < COLS; c++) {
      if (stats.h[c] !== 0) continue;              /* 非空列不能当井 */
      var edge = (c === 9 || c === 0) ? 0.5 : 0;   /* 并列时优先边缘井（只需一侧保持高度） */
      var sc = runs[c] + edge;
      if (sc > bestScore) { bestScore = sc; W = c; }
    }

    var mode = "attack";
    if (W < 0 || stats.maxH >= HIGH_DANGER_H || stats.holes >= DIG_HOLES) mode = "dig";
    else if (stats.maxH >= DIG_HIGH_H && stats.holes >= DIG_HIGH_HOLES) mode = "dig";
    return { stats: stats, well: W, depth: W >= 0 ? (runs[W] | 0) : 0, mode: mode };
  }

  /* ---------------------------------------------------------------- 攻击记账（engine 同口径） */
  function attackOf(preB2B, preCombo, lines, spin, perfect) {
    if (lines <= 0) return 0;
    var hard = lines >= 4 || (spin && spin.spin) || perfect;
    var isB2B = !!preB2B && hard;
    var extra = sfxComboAttack((preCombo | 0) + 1);
    return attackLines(lines, spin, isB2B, perfect, extra);
  }
  function nextB2B(preB2B, lines, spin, perfect) {
    if (lines <= 0) return !!preB2B;
    return lines >= 4 || (spin && spin.spin) || perfect;
  }
  function nextCombo(preCombo, lines) { return lines > 0 ? (preCombo | 0) + 1 : -1; }

  /* ---------------------------------------------------------------- 落点 BFS（带最短可执行计划）
     对 BFS 到的每个状态记录两类候选：
       1) 直落候选：plan = 去掉尾部软降的最短路径 + hard。
          hard 会从当前高度直接落到底 —— 这就是「有硬降可达的落点就不软降」：
          以前 BFS 会先软降十几拍再旋转/横移，现在同一落点直接给最短计划。
       2) T-Spin 候选：只有「静止状态 + 最后一步是旋转」才保留原路径 + 原地 hard
          （hard 下落距离 d=0，最后动作仍是 rotate，引擎才判 T-Spin）。
     同一落位 (rot,x,y) 只保留最短计划。 */
  function reachSet(grid, type, startRot, startX, startY) {
    var out = [], outKey = {}, seen = {}, queue = [];
    var s0 = { rot: startRot, x: startX, y: startY, path: [], lastRot: false, lastKick: 0 };
    seen[startRot + "," + startX + "," + startY + ",0,0"] = 1;
    queue.push(s0);
    var guard = 0;
    while (queue.length && guard++ < 5000) {
      var s = queue.shift();
      /* 1) 直落：从当前状态硬降到底（覆盖「高位横移/旋转后直接 hard」的短计划） */
      var gy = s.y;
      while (fits(grid, type, s.rot, s.x, gy + 1)) gy++;
      var dropPath = s.path;
      var di = dropPath.length - 1;
      while (di >= 0 && dropPath[di] === "soft") di--;
      dropPath = dropPath.slice(0, di + 1).concat(["hard"]);
      var dkey = "d" + s.rot + "|" + s.x + "|" + gy;
      if (!outKey[dkey] || outKey[dkey].plan.length > dropPath.length) {
        outKey[dkey] = { rot: s.rot, x: s.x, y: gy, plan: dropPath, lastRot: false, lastKick: 0 };
      }
      /* 2) 静止 + 最后一步旋转 → T-Spin 候选 */
      if (gy === s.y && s.lastRot) {
        var skey = "s" + s.rot + "|" + s.x + "|" + s.y + "|" + s.lastKick;
        if (!outKey[skey] || outKey[skey].plan.length > s.path.length + 1) {
          outKey[skey] = { rot: s.rot, x: s.x, y: s.y, plan: s.path.concat(["hard"]), lastRot: true, lastKick: s.lastKick };
        }
      }
      function push(rot, x, y, act, lastRot, lastKick) {
        var k = rot + "," + x + "," + y + "," + (lastRot ? 1 : 0) + "," + lastKick;
        if (seen[k]) return;
        seen[k] = 1;
        queue.push({ rot: rot, x: x, y: y, path: s.path.concat([act]), lastRot: lastRot, lastKick: lastKick });
      }
      if (fits(grid, type, s.rot, s.x - 1, s.y)) push(s.rot, s.x - 1, s.y, "left", false, 0);
      if (fits(grid, type, s.rot, s.x + 1, s.y)) push(s.rot, s.x + 1, s.y, "right", false, 0);
      var tabAll = kickTable(type);
      var toCW = (s.rot + 1) % 4, tabCW = tabAll[String(s.rot) + String(toCW)] || [];
      for (var i = 0; i < tabCW.length; i++) {
        var k1 = tabCW[i];
        if (fits(grid, type, toCW, s.x + k1[0], s.y + k1[1])) { push(toCW, s.x + k1[0], s.y + k1[1], "cw", true, i); break; }
      }
      var toCCW = (s.rot + 3) % 4, tabCCW = tabAll[String(s.rot) + String(toCCW)] || [];
      for (var j = 0; j < tabCCW.length; j++) {
        var k2 = tabCCW[j];
        if (fits(grid, type, toCCW, s.x + k2[0], s.y + k2[1])) { push(toCCW, s.x + k2[0], s.y + k2[1], "ccw", true, j); break; }
      }
      if (fits(grid, type, s.rot, s.x, s.y + 1)) push(s.rot, s.x, s.y + 1, "soft", false, 0);
    }
    for (var kk in outKey) out.push(outKey[kk]);
    return out;
  }

  /* ---------------------------------------------------------------- 单块候选
     start = 该块实际开始时的姿态 {rot,x,y}（正常 = 生成位；页面中途重规划 = 当前姿态） */
  function candidates(grid, piece, b2b, combo, garbage, ctx, start) {
    var reach = reachSet(grid, piece, start.rot, start.x, start.y);
    var out = [];
    for (var i = 0; i < reach.length; i++) {
      var c = reach[i];
      var sim = simPlace(grid, piece, c.rot, c.x, c.y, c.lastRot, c.lastKick);
      var st = boardStats(sim.grid);
      if (st.maxH >= MAX_H) continue;
      var atk = attackOf(b2b, combo, sim.lines, sim.spin, sim.perfect);
      var info = { lines: sim.lines, spin: sim.spin, perfect: sim.perfect, cells: sim.cells };
      var board = scoreBoard(ctx, sim.grid, st, info);
      /* 有垃圾待受时：多消行（挖/抵消）额外加分 */
      var digS = 0;
      if (garbage > 0 && sim.lines > 0) digS = sim.lines * W_GARBAGE_LINE * Math.min(3, 1 + garbage / 6);
      out.push({
        plan: c.plan, atk: atk, lines: sim.lines, spin: sim.spin, perfect: sim.perfect,
        grid: sim.grid, stats: st, cell: { rot: c.rot, x: c.x, y: c.y },
        score: atk * W_ATK + board + digS, boardScore: board + digS
      });
    }
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  /* 单人：抑制「第二口 I-only 凹槽」（排除井列、左右分计；深度 >= 2 才算债）。
     实测（n=600 seeds1-6）：I-only 平均区域数 1.21 → 0.17，四消/攻击不降；
     对局模式不吃这个罚分（垃圾波天然带凹槽，罚了反而掉攻击 0.345→0.293，见 report §4.6）。 */

  /* ---------------------------------------------------------------- 局面评分（不含攻击） */
  function scoreBoard(ctx, gridAfter, stAfter, info) {
    var s = 0;
    s -= stAfter.holes * W_HOLE;
    s -= stAfter.cover * W_COVER;
    s -= stAfter.bump * W_BUMP;
    if (stAfter.maxH > DANGER_H) s -= (stAfter.maxH - DANGER_H) * W_DEAD_H;
    if (stAfter.maxH >= HIGH_DANGER_H) s -= (stAfter.maxH - HIGH_DANGER_H + 1) * W_HIGH_RISK;
    if (stAfter.maxH >= MAX_H) s -= 200000;
    if (W_HEIGHT_CLEAR > 0 && stAfter.maxH >= DANGER_H) s += info.lines * W_HEIGHT_CLEAR;
    if (ctx.mode === "dig") return s + info.lines * W_DIG_LINE;
    var W = ctx.well;
    var occWell = false;
    for (var i = 0; i < info.cells.length; i++) if (info.cells[i][0] === W) { occWell = true; break; }
    /* 井列保护：只有四消 / T-Spin Double 及以上（≥2 行）才允许占用井列。
       T-Spin Single/Mini 只为 1~2 攻击，却会在井列上造洞（洞上方还留 2 行），不再豁免。 */
    var spinWellOK = info.spin && info.spin.spin && info.lines >= 2;
    var quadOK = info.lines >= 4 || spinWellOK;
    if (occWell && !quadOK) s -= W_OCC_WELL;
    if (info.lines > 0 && info.lines < 4 && !(info.spin && info.spin.spin)) s -= W_BREAK_B2B;
    s += Math.min(missRun(gridAfter, W), 4) * W_RUN;
    s += fillTarget(gridAfter, W) * W_FILL;
    return s;
  }

  /* ---------------------------------------------------------------- 根层候选（当前块 + HOLD 分支） */
  function rootsOf(state) {
    var grid = state.board;
    var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
    var ctx = ctxOf(grid);
    var roots = [];
    var curStart = { rot: state.cur.rot | 0, x: state.cur.x | 0, y: state.cur.y };
    var cands = candidates(grid, state.cur.type, b2b, combo, garbage, ctx, curStart);
    for (var r0 = 0; r0 < cands.length && r0 < 64; r0++) {
      var c = cands[r0];
      roots.push({
        plan: c.plan, first: c, qi: 0, ctx: ctx, learnType: state.cur.type, learnHold: false,
        node: { grid: c.grid, b2b: nextB2B(b2b, c.lines, c.spin, c.perfect), combo: nextCombo(combo, c.lines) }
      });
    }
    /* HOLD 分支：把当前块存进 HOLD，改打换出来的那块。
       若当前是 I 而井深还不够 4 → 鼓励把 I 存起来等井（这是四消频率的关键）。
       ⚠ 只存 I 不看后续会踩坑：截图局面（seed 1568026501 第 19 块）里，
       把 I 存起来后，换出来的 T 放最右边（rot3 x8）再「换回 I 竖放最左列」就能四消；
       旧评估只看 T 这一手的 immediate 分，永远选中间那手。这里给 hold-I 分支加
       2 步前瞻：对每个「换出来的块」落点，模拟下一块把 I 换回来、I 四消的收益。 */
    if (state.canHold && state.cur) {
      var held = state.hold || (state.next && state.next[0]) || null;
      if (held && held !== state.cur.type) {
        var qShift = state.hold ? 0 : 1;
        var hc = candidates(grid, held, b2b, combo, garbage, ctx, spawnPose(grid, held));
        var wantHoldI = (state.cur.type === "I" && state.hold !== "I" && ctx.depth < 4);
        /* 当前块是 I、这次 hold 会把它存起来，且后面还有一块可以用来「换回 I」 */
        var stashILook = (state.cur.type === "I" && held !== "I" &&
                         state.next && state.next[qShift] && ctx.well < 0);
        for (var h0 = 0; h0 < hc.length && h0 < 32; h0++) {
          var h = hc[h0];
          var holdScore = h.score - HOLD_PENALTY + (wantHoldI ? W_HOLD_I : 0);
          var iQuadInfo = null;
          if (stashILook) {
            try{
              var nb2 = nextB2B(b2b, h.lines, h.spin, h.perfect);
              var nc2 = nextCombo(combo, h.lines);
              var ctx2 = ctxOf(h.grid);
              var iCands = candidates(h.grid, "I", nb2, nc2, garbage, ctx2, spawnPose(h.grid, "I"));
              for (var ii = 0; ii < iCands.length; ii++) {
                if (iCands[ii].lines === 4) { iQuadInfo = { cell: iCands[ii].cell }; break; }
              }
            }catch(e){ iQuadInfo = null; }
          }
          /* 只在同一 hold 分支内给「能接 I 四消」的落点加固定奖励，避免把未来一整个
             I 四消的分数直接叠进来导致 hold 分支被过度高估（会掉攻击/堆高）。 */
          if (iQuadInfo) { h.score += W_HOLD_I_QUAD; h.boardScore += W_HOLD_I_QUAD; }
          roots.push({
            plan: ["hold"].concat(h.plan), first: h, qi: qShift, ctx: ctx, learnType: held, learnHold: true,
            node: { grid: h.grid, b2b: nextB2B(b2b, h.lines, h.spin, h.perfect), combo: nextCombo(combo, h.lines) },
            score: holdScore + (iQuadInfo ? W_HOLD_I_QUAD : 0),
            iQuad: iQuadInfo
          });
        }
      }
    }
    if (LEARNED_RERANK != 0) {
      var lrBefore = lrStats(state.board);
      for (var lri = 0; lri < roots.length; lri++) roots[lri].lscore = lrScore(state, roots[lri], lrBefore);
      roots.sort(function(a,b){
        var sa = a.score != null ? a.score : a.first.score;
        var sb = b.score != null ? b.score : b.first.score;
        return (sb + LEARNED_RERANK * b.lscore) - (sa + LEARNED_RERANK * a.lscore);
      });
      return roots;
    }
    roots.sort(function (a, b) {
      var sa = a.score != null ? a.score : a.first.score;
      var sb = b.score != null ? b.score : b.first.score;
      return sb - sa;
    });
    return roots;
  }

  /* ---------------------------------------------------------------- beam 搜索（当前块 + 下 1 块） */
  function beamSearch(state, roots) {
    var depth = DEPTH;
    var beam = BEAM;
    var expand2 = EXPAND2;
    if (depth <= 1) return roots[0];
    var garbage = state.garbage | 0;
    var layer = [];
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      layer.push({ root: r, node: r.node, qi: r.qi, cum: r.first.atk * W_ATK, curBoard: r.first.boardScore });
    }
    for (var d = 1; d < depth; d++) {
      var next = [];
      var limit = layer.length > expand2 ? expand2 : layer.length;
      for (var li = 0; li < limit; li++) {
        var L = layer[li];
        var piece = state.next && state.next[L.qi];
        if (!piece) { next.push(L); continue; }
        var ctx = { stats: boardStats(L.node.grid), well: L.root.ctx.well, depth: 0, mode: L.root.ctx.mode };
        var cands = candidates(L.node.grid, piece, L.node.b2b, L.node.combo, garbage, ctx, spawnPose(L.node.grid, piece));
        next.push(L);
        for (var ci = 0; ci < cands.length && ci < beam; ci++) {
          var c = cands[ci];
          next.push({
            root: L.root, qi: L.qi + 1,
            node: { grid: c.grid, b2b: nextB2B(L.node.b2b, c.lines, c.spin, c.perfect), combo: nextCombo(L.node.combo, c.lines) },
            cum: L.cum + c.atk * W_ATK, curBoard: c.boardScore
          });
        }
      }
      next.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
      layer = next.slice(0, beam);
      if (!layer.length) return roots[0];
    }
    layer.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
    return layer[0].root;
  }

  /* ---------------------------------------------------------------- 对战用的「挖掘 beam 搜索」
     移植自挖掘挑战页的 digBotSolveSync（按块数做 beam，目标把洞清到 0）：
       · 状态 = 盘面 + 队列下标 + hold；每层枚举所有 rot/x 硬降落点；
       · 先到 holes===0 即返回（最少块数）；搜不到就返回「最深一层里洞/覆盖最少」的根动作；
       · 预算是确定性的：thinkMs 越大 → depthCap/beam/maxExpands 越大（时间越充足挖得越深）。
     只在对战 BOT 进入 DIG 模式时调用；返回的是「当前块」的可执行动作数组（含 hard）。 */

  /* 从上方硬降：返回落点 y；放不下（顶部被堵）返回 -1。 */
  function dropYAt(grid, type, rot, x) {
    if (x < -3 || x > COLS) return -1;
    if (!fits(grid, type, rot, x, 0)) return -1;
    var y = 0;
    while (fits(grid, type, rot, x, y + 1)) y++;
    return y;
  }

  function digStateScore(st) {
    return st.holes * 1000 + st.cover * 2 + st.maxH * 8 + st.bump * 2;
  }

  function digSearchPlan(state, ctx, thinkMs) {
    var grid0 = state.board;
    var next = (state.next || []).slice(0, 10);
    var b2b0 = !!state.b2b, combo0 = state.combo | 0;
    var maxDepth = Math.max(1, Math.min(8, 1 + Math.floor((thinkMs || DIG_THINK_DEFAULT) / 40)));
    var beamW = Math.max(4, Math.min(24, 4 + Math.floor((thinkMs || DIG_THINK_DEFAULT) / 25)));
    var maxExpands = Math.max(200, Math.min(20000, Math.round((thinkMs || DIG_THINK_DEFAULT) * 20)));
    var expands = 0, solvedPlan = null, bestPlan = null, bestKey = null;

    var bestFirstHoles = -1;
    function consider(g, depth, rootPlan, firstHoles) {
      var st = boardStats(g);
      if (st.holes === 0) { solvedPlan = rootPlan; digLast.firstHoles = firstHoles; return true; }
      var key = st.holes * 1000000 + st.cover * 1000 + st.maxH * 10 + st.bump;
      if (bestKey === null || key < bestKey) { bestKey = key; bestPlan = rootPlan; bestFirstHoles = firstHoles; }
      return false;
    }

    /* ---- 根层：当前块（含 HOLD 分支），必须用 reachSet 保证动作可执行 ---- */
    var roots = [];
    var cur = state.cur;
    var reach = reachSet(grid0, cur.type, cur.rot | 0, cur.x | 0, cur.y);
    for (var i = 0; i < reach.length; i++) {
      var r = reach[i];
      var sim = simPlace(grid0, cur.type, r.rot, r.x, r.y, r.lastRot, r.lastKick);
      var st = boardStats(sim.grid);
      if (st.maxH >= MAX_H) continue;
      roots.push({ grid: sim.grid, q: 0, hold: state.hold || null, plan: r.plan, stats: st, score: digStateScore(st), firstHoles: st.holes });
    }
    if (state.canHold && cur) {
      var held = state.hold || next[0] || null;
      if (held && held !== cur.type) {
        var qHold = state.hold ? 0 : 1;
        for (var rot = 0; rot < 4; rot++) {
          for (var x = 0; x < COLS; x++) {
            var y = dropYAt(grid0, held, rot, x);
            if (y < 0) continue;
            var simH = simPlace(grid0, held, rot, x, y, false, 0);
            var stH = boardStats(simH.grid);
            if (stH.maxH >= MAX_H) continue;
            /* held 的生成姿态做一遍 fitsSpawn 检查（换牌后从标准生成位出来） */
            var sp = spawnPose(grid0, held);
            if (!fits(grid0, held, 0, sp.x, sp.y)) continue;
            var pathH = (function () {
              var rs = reachSet(grid0, held, sp.rot, sp.x, sp.y);
              for (var k = 0; k < rs.length; k++) if (rs[k].rot === rot && rs[k].x === x && rs[k].y === y) return rs[k].plan;
              return null;
            })();
            if (!pathH) continue;
            roots.push({ grid: simH.grid, q: qHold, hold: cur.type, plan: ["hold"].concat(pathH), stats: stH, score: digStateScore(stH), firstHoles: stH.holes });
          }
        }
      }
    }
    if (!roots.length) return null;
    expands += roots.length;
    roots.sort(function (a, b) { return a.score - b.score; });
    var frontier = roots.slice(0, beamW);
    for (var fi = 0; fi < roots.length; fi++) if (consider(roots[fi].grid, 0, roots[fi].plan, roots[fi].firstHoles)) break;

    /* ---- 深层：从队列里依次取块继续挖；按层数/预算 anytime 加深 ---- */
    for (var d = 0; d < maxDepth && !solvedPlan && expands < maxExpands; d++) {
      var layer = [];
      for (var ld = 0; ld < frontier.length && expands < maxExpands; ld++) {
        var F = frontier[ld];
        var piece = next[F.q];
        if (!piece) continue;
        var ysp = spawnPose(F.grid, piece);
        if (!fits(F.grid, piece, ysp.rot, ysp.x, ysp.y)) continue;   /* 顶死 */
        for (var rot2 = 0; rot2 < 4; rot2++) {
          for (var x2 = 0; x2 < COLS; x2++) {
            var y2 = dropYAt(F.grid, piece, rot2, x2);
            if (y2 < 0) continue;
            expands++;
            var sim2 = simPlace(F.grid, piece, rot2, x2, y2, false, 0);
            var st2 = boardStats(sim2.grid);
            if (st2.maxH >= MAX_H) continue;
            var node = { grid: sim2.grid, q: F.q + 1, hold: F.hold, plan: F.plan, stats: st2, score: digStateScore(st2), firstHoles: F.firstHoles };
            if (st2.holes === 0) { solvedPlan = F.plan; break; }
            layer.push(node);
          }
          if (solvedPlan) break;
        }
        if (solvedPlan) break;
      }
      if (solvedPlan) break;
      layer.sort(function (a, b) { return a.score - b.score; });
      /* 逐层记录「最深一层里最好的根计划」：没挖通时也返回当前预算下最好的那一手 */
      for (var bj = 0; bj < layer.length && bj < beamW; bj++) consider(layer[bj].grid, d + 1, layer[bj].plan, layer[bj].firstHoles);
      if (!layer.length) break;
      frontier = layer.slice(0, beamW);
    }
    digLast.used = thinkMs || DIG_THINK_DEFAULT;
    digLast.depth = maxDepth;
    digLast.expands = expands;
    digLast.solved = !!solvedPlan;
    digLast.firstHoles = solvedPlan ? digLast.firstHoles : bestFirstHoles;
    return solvedPlan || bestPlan;
  }

  /* ---------------------------------------------------------------- 兜底：直接落生成列 */
  function fallbackPlan() { return ["hard"]; }

  /* ---------------------------------------------------------------- 对外：I-only 统计
     排除井列，左右两侧分别统计「只有 I 能填」的 1 格宽凹槽（深度 >= 2 才算真债）。
     页面用它把井列和 I-only 债画/显示出来（以前可视化看不到简单 BOT 的井列）。 */
  function iOnlyFromHeights(h, W, minDep) {
    minDep = minDep || 2;
    var left = 0, right = 0, regL = 0, regR = 0, totalReg = 0;
    for (var c = 0; c < COLS; c++) {
      var l = c > 0 ? h[c - 1] : h[c + 1];
      var r = c < COLS - 1 ? h[c + 1] : h[c - 1];
      var d = Math.min(l, r) - h[c];
      if (d < minDep) continue;
      totalReg++;
      if (c === W) continue;
      if (c < W) { left += d; regL++; } else { right += d; regR++; }
    }
    return {
      well: W, left: left, right: right, regL: regL, regR: regR,
      regions: regL + regR, totalRegions: totalReg
    };
  }
  function aiASimpleMeta(state) {
    if (!state || !state.board) return null;
    var ctx = ctxOf(state.board);
    return iOnlyFromHeights(ctx.stats.h, ctx.well, 2);
  }

  /* ---------------------------------------------------------------- 落点预览（实验室可视化用）
     返回当前块 + 后续 count-1 块「按本 BOT 自己的评估」会放的位置：
       · 第 1 块严格按传入的真实计划推演（与 aiASimplePlan 的结果一致）；
       · 后续块用 candidates() 的单步最优（与本 BOT 的候选评估同口径），
         不跑完整 beam，避免预览拖慢规划；
       · 只读 state，不改任何全局/盘面。 */
  function aiASimplePreview(state, count, plan) {
    if (!state || !state.cur || !state.board) return [];
    count = count | 0;
    if (count < 1) count = 1;
    if (count > 4) count = 4;
    var acts = (plan || []).slice();
    if (!acts.length) return [];
    var bd = cloneGrid(state.board);
    var out = [];
    var type = state.cur.type, rot = state.cur.rot | 0, x = state.cur.x | 0, y = state.cur.y;
    var hold = state.hold || null, next = (state.next || []).slice();
    var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
    /* 第一块：hold 动作先换牌，再从标准生成位推演计划 */
    if (acts[0] === "hold") {
      var h = hold || next[0];
      if (!h) return [];
      if (!hold) next = next.slice(1);
      type = h;
      rot = 0;
      var sp = spawnPose(bd, h);
      x = sp.x; y = sp.y;
      hold = state.cur.type;
      acts = acts.slice(1);
    }
    if (!acts.length) return [];
    var lastRot = false;
    for (var i = 0; i < acts.length; i++) {
      var a = acts[i];
      if (a === "left" || a === "right") {
        var dx = a === "left" ? -1 : 1;
        if (fits(bd, type, rot, x + dx, y)) x += dx;
      } else if (a === "cw" || a === "ccw") {
        var to = (rot + (a === "cw" ? 1 : 3)) % 4;
        var table = null;
        try { table = kickTable(type)[String(rot) + String(to)]; } catch (e) { table = null; }
        if (!table) table = [[0, 0]];
        for (var k = 0; k < table.length; k++) {
          var off = table[k];
          if (fits(bd, type, to, x + off[0], y + off[1])) {
            x += off[0]; y += off[1]; rot = to; lastRot = true;
            break;
          }
        }
      } else if (a === "soft") {
        if (fits(bd, type, rot, x, y + 1)) y++;
      } else if (a === "hard") {
        while (fits(bd, type, rot, x, y + 1)) y++;
        break;
      }
    }
    out.push({ type: type, rot: rot, x: x, y: y });
    var sim = simPlace(bd, type, rot, x, y, lastRot, 0);
    bd = sim.grid;
    b2b = nextB2B(b2b, sim.lines, sim.spin, sim.perfect);
    combo = nextCombo(combo, sim.lines);

    /* 后续块：本 BOT 单步候选第一名（不跑 beam，预览要轻） */
    for (var n = 1; n < count; n++) {
      var piece = next[0];
      if (!piece) break;
      var ctx = ctxOf(bd);
      var sp2 = spawnPose(bd, piece);
      var cands = candidates(bd, piece, b2b, combo, garbage, ctx, sp2);
      if (!cands.length) break;
      var c = cands[0];
      out.push({ type: piece, rot: c.cell.rot, x: c.cell.x, y: c.cell.y });
      var sim2 = simPlace(bd, piece, c.cell.rot, c.cell.x, c.cell.y, c.lastRot || false, c.lastKick || 0);
      bd = sim2.grid;
      b2b = nextB2B(b2b, sim2.lines, sim2.spin, sim2.perfect);
      combo = nextCombo(combo, sim2.lines);
      next = next.slice(1);
    }
    return out;
  }

  /* ---------------------------------------------------------------- 对外入口 */
  function aiASimplePlan(state) {
    if (!state || !state.cur || !state.board) return fallbackPlan();
    try {
      var roots = rootsOf(state);
      if (!roots.length) return fallbackPlan();
      var best = DEPTH <= 1 ? roots[0] : beamSearch(state, roots);
      if (!best || !best.plan || !best.plan.length) best = roots[0];
      /* 挖掘救援：普通 2 层评估「没能减少洞」时（DIG 模式），再用挖掘 beam 搜索
         找一个能真正挖掉洞的当前块动作；预算越大/层数越深（thinkMs → 确定性展开数/层数）。
         普通评估已经能挖洞时不跑，避免拖慢/拖差正常对局。 */
      try{
        var ctxPlan = ctxOf(state.board);
        if (ctxPlan.mode === "dig" && best && best.first) {
          var curHoles = ctxPlan.stats.holes;
          var bestHoles = (best.first.stats && best.first.stats.holes != null) ? best.first.stats.holes : curHoles;
          var thinkMs = 0;
          try{
            thinkMs = (state.thinkMs != null) ? (state.thinkMs | 0)
              : ((typeof window !== "undefined" && window.__battleBotThinkMs != null) ? (window.__battleBotThinkMs | 0) : DIG_THINK_DEFAULT);
          }catch(e){ thinkMs = DIG_THINK_DEFAULT; }
          /* 只在普通 2 层评估连「减少一个洞」都做不到时，才调用挖掘搜索；
             这样正常对局的选择不变（避免为了挖洞牺牲攻击/堆高），只在卡死局面启用。 */
          /* 「卡死才挖」：正常评估能消行 / 能减洞时一律走正常路径（攻击优先）；
             只有「高堆（maxH≥16 或 cover≥10）+ 这一手消不到行 + 也减不了洞」才用挖掘救援。
             实测放开条件会牺牲攻击/存活（vs CC 0.4008→0.3577），所以默认只救急。 */
          var stuck = (ctxPlan.stats.maxH >= 16 || ctxPlan.stats.cover >= 10) &&
                      (!best.first.lines || best.first.lines <= 0);
          var hasGarbage = (state.garbage | 0) > 0 || gridHasGarbage(state.board);
          if (DIG_RESCUE_GARBAGE_ONLY && !hasGarbage) {
            /* 无垃圾压力：不做挖掘救援（自造洞交给普通 DIG 评估，避免越挖越高） */
          } else if (thinkMs > 0 && stuck && bestHoles >= curHoles) {
            var digP = digSearchPlan(state, ctxPlan, thinkMs);
            if (digP && digP.length) {
              try{ window.__lastDigInfo = { depth: digLast.depth, expands: digLast.expands, solved: digLast.solved, thinkMs: digLast.used, firstHoles: digLast.firstHoles, curHoles: curHoles, bestHoles: bestHoles }; }catch(e){}
              /* 只有确实比普通评估少洞（或直接挖到 0）才改用它 */
              if (digLast.solved || (digLast.firstHoles >= 0 && digLast.firstHoles < bestHoles)) return digP;
            }
          }
        }
      }catch(e){}
      /* 调试（window.__aiSimpleDebug=1 时记录最近 200 次规划，供浏览器探针核对执行） */
      try {
        if (typeof window !== "undefined" && window.__aiSimpleDebug) {
          var h = window.__aiPlanHist || (window.__aiPlanHist = []);
          var fc = best.first && best.first.cell ? best.first.cell : null;
          h.push({
            type: state.cur.type, pose: [state.cur.rot, state.cur.x, state.cur.y],
            hold: state.hold, canHold: state.canHold, pieces: state.pieces | 0,
            vs: state.vs, hs: boardStats(state.board).h, holes: boardStats(state.board).holes,
            plan: best.plan.slice(0, 16), planLen: best.plan.length,
            cell: fc ? { rot: fc.rot, x: fc.x, y: fc.y } : null,
            lines: best.first ? best.first.lines : 0, atk: best.first ? best.first.atk : 0,
            spin: (best.first && best.first.spin && best.first.spin.spin) ? (best.first.spin.mini ? "mini" : "ts") : "",
            well: ctxOf(state.board).well
          });
          if (h.length > 200) h.shift();
        }
      } catch (e) {}
      return best.plan;
    } catch (e) {
      try { console.log("[aiASimplePlan] " + ((e && e.stack) || e)); } catch (e2) {}
      return fallbackPlan();
    }
  }

  try { window.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { globalThis.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { window.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { globalThis.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { window.aiASimplePreview = aiASimplePreview; } catch (e) {}
  try { globalThis.aiASimplePreview = aiASimplePreview; } catch (e) {}
})();
