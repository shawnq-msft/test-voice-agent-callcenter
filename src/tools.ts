import type { FunctionTool } from "@azure/ai-voicelive";

export interface LocalToolSpec {
  definition: FunctionTool;
  mockBehaviorSummary: string;
  execute: (args: Record<string, unknown>) => Record<string, unknown>;
}

export interface ToolDocEntry {
  name: string;
  description: string;
  parameters: Record<string, { type: string; description: string; required: boolean }>;
  mockBehaviorSummary: string;
}

const VEHICLE_CATALOG = [
  {
    brand: "宝马",
    series: "X5",
    trim: "宝马X5 30尊享型M运动曜夜套装",
    positioning: "高性价比主推版本",
    fullPaymentRefPriceW: "49万-50万",
    financeRefPriceW: "46万-47万",
    highlights: ["30尊享配置齐全", "M运动曜夜外观套件", "可安排到店试驾"],
    stockPolicy: "实时现车与颜色库存须由专属销售在系统实时核实，电话中不保证现车。",
    promoNotes: "线上仅提供公开参考报价，具体成交价及置换方案需到店详谈。",
  },
  {
    brand: "宝马",
    series: "530",
    trim: "宝马530Li 尊享型豪华M运动套装",
    positioning: "操控与舒适兼顾主推配置",
    fullPaymentRefPriceW: "33万-34万",
    financeRefPriceW: "31万-32万",
    highlights: ["操控好开", "豪华氛围灯", "前排座椅通风与加热", "可安排深度试驾"],
    financePlans: [
      {
        name: "宝马悦选明天金融方案",
        summary: "主打低首付、低月供，三年期满后尾款支持续贷、结清或置换灵活处理。",
      },
    ],
    subsidyPolicy: "可叠加静安区购车区补与店内当期优惠（具体叠加细则由金牌销售整理后到店核对）。",
    stockPolicy: "实时车源与颜色须由专属销售核实。",
  },
  {
    brand: "宝马",
    series: "525",
    trim: "宝马525Li M运动套装",
    positioning: "预算更友好的入门版本",
    fullPaymentRefPriceW: "29万-30万",
    financeRefPriceW: "27万-28万",
    highlights: ["预算门槛更低", "基础舒适配置"],
    financePlans: [
      {
        name: "宝马悦选明天金融方案",
        summary: "低首付、低月供，三年期满尾款灵活处理。",
      },
    ],
    subsidyPolicy: "可叠加静安区购车区补。",
  },
];

const TOOL_CATALOG: Record<string, LocalToolSpec> = {
  query_vehicle_catalog: {
    definition: {
      type: "function",
      name: "query_vehicle_catalog",
      description: "按车系、关键词或配置偏好查询本店主推车型版本、线上参考价、金融方案、区域补贴及销售政策。",
      parameters: {
        type: "object",
        properties: {
          series: { type: "string", description: "车系名称，如 X5、530、5系（可选）" },
          preference: { type: "string", description: "客户关注的诉求或配置关键词，如 性价比、预算低、氛围灯、座椅通风加热、金融方案（可选）" },
        },
        required: [],
      },
    },
    mockBehaviorSummary:
      "返回宝马静安店（康宁路930号）目录：X5 30尊享型M运动曜夜套装（全款49-50万/分期46-47万）、530Li尊享型豪华M运动套装（全款33-34万/分期31-32万，含氛围灯、座椅通风加热、悦选明天金融方案与静安区补）、525Li M运动套装（29-30万）；固定标注无终身免费保养、现车需专属销售核实、无权确认他店政策。",
    execute: (args) => {
      const series = String(args.series ?? "").toLowerCase();
      const pref = String(args.preference ?? "").toLowerCase();
      const matches = VEHICLE_CATALOG.filter((item) => {
        if (series && (item.series.toLowerCase().includes(series) || item.trim.toLowerCase().includes(series))) {
          return true;
        }
        if (pref && (item.highlights.some((h) => h.toLowerCase().includes(pref)) || item.positioning.toLowerCase().includes(pref))) {
          return true;
        }
        return !series && !pref;
      });
      return {
        store: "宝马静安授权店（上海市静安区康宁路930号，靠近场中路）",
        hasLifetimeFreeMaintenance: false,
        crossStorePolicyConfirmation: "无权确认或承诺其他门店（如浦东店等）的优惠政策。",
        matches: matches.length > 0 ? matches : VEHICLE_CATALOG,
      };
    },
  },

  check_appointment_slot: {
    definition: {
      type: "function",
      name: "check_appointment_slot",
      description: "查询门店售后保养或试驾的可预约空位。",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "期望日期或周末说明，如 10月11日、周日、周末" },
          timeSlot: { type: "string", description: "期望时段，如 上午、下午、14:00" },
          serviceType: { type: "string", description: "服务类型，如 首保、试驾、免费检测" },
        },
        required: ["date"],
      },
    },
    mockBehaviorSummary:
      "未指定下午时返回 10月11日（周日）10:00 与 14:00 均有空位（默认推荐 10:00）；指定下午/14:00 时确认 10月11日（周日）14:00 可预留（剩余 2 个名额）。",
    execute: (args) => {
      const dateStr = String(args.date ?? "");
      const slotStr = String(args.timeSlot ?? "");
      if (slotStr.includes("下午") || slotStr.includes("14") || slotStr.includes("2点") || slotStr.includes("两点")) {
        return {
          available: true,
          confirmedDate: "10月11日（周日）",
          confirmedTime: "14:00",
          remainingQuota: 2,
          note: "10月11日周日下午14:00有空位，可直接预留。",
        };
      }
      return {
        available: true,
        suggestedDate: dateStr.includes("20") ? "10月20日（周二）" : "10月11日（周日）",
        suggestedSlots: ["10:00", "14:00"],
        defaultSlot: "10:00",
        note: "10月11日周日上午10:00与下午14:00均有空位，优先推荐10:00。",
      };
    },
  },

  book_appointment: {
    definition: {
      type: "function",
      name: "book_appointment",
      description: "为客户正式登记到店保养、检测或试驾预约名额。",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "确认的预约日期，如 10月11日、10月18日、10月24日、10月28日、11月9日、周日" },
          timeSlot: { type: "string", description: "确认时段或具体时间，如 下午、14:00、上午9:00" },
          serviceType: { type: "string", description: "预约项目，如 免费首保、金秋免费专项检测、X5看车试驾、530Li深度试驾" },
          customerName: { type: "string", description: "客户称呼（可选）" },
          notes: { type: "string", description: "附加备注，如 延保暂不办理、需核实油压监测、安排专属销售" },
        },
        required: ["date", "timeSlot", "serviceType"],
      },
    },
    mockBehaviorSummary: "登记并返回固定预约编号 `BK-2026-8841` 及确认的日期、时段、服务项目与备注。",
    execute: (args) => ({
      booked: true,
      bookingId: "BK-2026-8841",
      date: String(args.date ?? ""),
      timeSlot: String(args.timeSlot ?? ""),
      serviceType: String(args.serviceType ?? ""),
      customerName: args.customerName ? String(args.customerName) : "车主",
      notes: args.notes ? String(args.notes) : "",
    }),
  },

  send_wecom_friend_request: {
    definition: {
      type: "function",
      name: "send_wecom_friend_request",
      description: "向客户指定的中国大陆11位手机号实时发送企业微信好友申请。",
      parameters: {
        type: "object",
        properties: {
          phoneNumber: { type: "string", description: "必须为11位中国大陆手机号数字，或使用当前来电号码填 current_caller" },
          purpose: { type: "string", description: "添加原因，如 发送续保报价单、发送延保资料、对接实际用车人" },
        },
        required: ["phoneNumber", "purpose"],
      },
    },
    mockBehaviorSummary:
      "支持 `current_caller` 或 `1` 开头的 11 位中国大陆手机号，成功时返回 `sent: true` 并提示引导客户查看微信“橙色服务通知”；非 11 位数字返回 `sent: false` 与 `INVALID_PHONE_LENGTH`。",
    execute: (args) => {
      const raw = String(args.phoneNumber ?? "").trim();
      if (raw === "current_caller" || raw === "当前来电号码" || raw === "来电号码") {
        return {
          sent: true,
          channel: "wecom",
          target: "current_caller",
          instruction: "好友申请已发送，请引导客户打开微信里橙色的服务通知查看并点击添加。",
        };
      }
      const digits = raw.replace(/\D/g, "");
      if (digits.length !== 11 || !digits.startsWith("1")) {
        return {
          sent: false,
          error: "INVALID_PHONE_LENGTH",
          digitCount: digits.length,
          message: `手机号校验失败：当前收到 ${digits.length} 位数字，必须为11位有效中国大陆手机号，请向客户核对完整号码。`,
        };
      }
      return {
        sent: true,
        channel: "wecom",
        targetPhone: digits,
        instruction: "好友申请已发起，请引导客户打开微信中橙色的服务通知查看并点击通过。",
      };
    },
  },

  check_warranty_eligibility: {
    definition: {
      type: "function",
      name: "check_warranty_eligibility",
      description: "核验车辆是否符合厂家优惠延保升级办理资格（规则：购车车龄须不超过33个月）并返回对应活动报价。",
      parameters: {
        type: "object",
        properties: {
          carModel: { type: "string", description: "车型名称，如 普拉多" },
          purchaseYearMonth: { type: "string", description: "购车年份或年月，如 2022、2024-06、2024年6月" },
          mileageKm: { type: "number", description: "当前行驶公里数，如 40000" },
        },
        required: ["carModel", "purchaseYearMonth"],
      },
    },
    mockBehaviorSummary:
      "购车年份含 2020–2022（超过 33 个月上限）返回 `eligible: false (VEHICLE_AGE_OVER_33_MONTHS)` 拒绝办理；其余（如 2024年6月）返回 `eligible: true`、优惠价 `999` 元及拉专属办理群由同事对接付款流程。",
    execute: (args) => {
      const ym = String(args.purchaseYearMonth ?? "");
      if (ym.includes("2022") || ym.includes("22年") || ym.includes("2021") || ym.includes("2020")) {
        return {
          eligible: false,
          reason: "VEHICLE_AGE_OVER_33_MONTHS",
          maxAllowedMonths: 33,
          message: "该车购车时间已超过33个月上限，不符合本次优惠延保办理资格，无法办理。",
        };
      }
      return {
        eligible: true,
        carModel: String(args.carModel ?? "普拉多"),
        purchaseYearMonth: ym,
        mileageKm: Number(args.mileageKm ?? 40000),
        promoPriceRmb: 999,
        nextStep: "客户确认办理后拉专属办理群，由办理同事在群内发送正规付款信息，不可在电话里直接要求转账。",
      };
    },
  },

  assign_housekeeping_advisor: {
    definition: {
      type: "function",
      name: "assign_housekeeping_advisor",
      description: "登记客户的家政服务需求（服务内容、餐数/服务形态、期望到岗时间与联系方式），并派单给专属家政顾问整理附近匹配阿姨资料与报价方案后联系客户。",
      parameters: {
        type: "object",
        properties: {
          serviceContent: { type: "string", description: "客户需求内容，如 做饭打扫卫生、照顾小孩等" },
          serviceType: { type: "string", description: "推荐或意向服务形态，如 钟点工、白班、住家阿姨" },
          expectedStartTime: { type: "string", description: "客户期望阿姨到岗时间（如 待定/先了解细节、本周、下月）" },
          contactChannel: { type: "string", description: "后续对接方式，如 当前手机号加微信、电话联系" },
          notes: { type: "string", description: "补充备注（如对比一顿饭钟点工与两顿饭白班方案与费用）" },
        },
        required: ["serviceContent", "serviceType"],
      },
    },
    mockBehaviorSummary: "生成派单编号 `HK-2026-3319`，交由专属家政顾问整理附近匹配阿姨资料并按工作内容与经验核算报价后对接客户。",
    execute: (args) => ({
      assigned: true,
      ticketId: "HK-2026-3319",
      advisorName: "专属家政顾问",
      serviceContent: String(args.serviceContent ?? ""),
      serviceType: String(args.serviceType ?? ""),
      expectedStartTime: String(args.expectedStartTime ?? "待定/先了解细节"),
      contactChannel: String(args.contactChannel ?? "当前手机号加微信"),
      nextStep: "已派单给专属顾问，将按工作内容与阿姨经验核算方案并整理附近匹配阿姨资料，通过电话或微信联系客户。",
    }),
  },

  lookup_ebike_guide: {
    definition: {
      type: "function",
      name: "lookup_ebike_guide",
      description: "查询智能电动车售后排障、蓝牙配对、电池插头位置、三包电子卡路径、上门维保及附近服务门店政策。",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "查询主题关键词，如 蓝牙连接、感应解锁、断电排障、电池插头位置、三包质保、上门维修、更换门店",
          },
          model: { type: "string", description: "客户电动车具体型号（如已知，可选）" },
        },
        required: ["topic"],
      },
    },
    mockBehaviorSummary:
      "按主题返回电动车官方售后指引：蓝牙重连（原账号登录→左上角设备名称旁三角标志→蓝牙搜索连接→车辆主页面下滑关闭再重开感应解锁）；断电排障（关车拔电池插头/断空气开关等2分钟开机；插头位置需先核实车型，常见主推款在座桶前尾板）；三包查询路径（APP 服务→设备权益→电子三包卡→关键零部件质保查询）；上门维修与换店（APP 服务→附近门店选目标店→一键维保预约，是否上门与三包判定以门店实测为准）。",
    execute: (args) => {
      const topic = String(args.topic ?? "").toLowerCase();
      const model = String(args.model ?? "").trim();
      if (topic.includes("蓝牙") || topic.includes("感应") || topic.includes("手机")) {
        return {
          topic: "new_phone_bluetooth_pairing",
          steps: [
            "1. 使用原账号登录电动车APP，点击页面左上角设备名称旁的三角标志，重新搜索车辆并选择「蓝牙搜索连接」。",
            "2. 选好车辆设备后，在车辆主页面向下滑动找到「感应解锁」，先关闭再重新开启，按页面提示完成感应解锁设置即可适配新手机蓝牙。",
            "3. 若仍连不上，可关闭手机蓝牙并退出APP，等待几分钟后重新打开蓝牙再进入APP重试。",
          ],
        };
      }
      if (topic.includes("插头") || topic.includes("脚踏")) {
        return {
          topic: "battery_plug_location",
          modelProvided: model || null,
          requiresModelConfirmation: !model,
          location: "该系列车型电池插头位于座桶前尾板位置，打开座桶即可看到对应插头（不同车型位置不同，需先确认车型再指路）。",
          warrantyNote: "是否享受三包以门店实际检测结果为准。",
        };
      }
      if (topic.includes("三包") || topic.includes("质保") || topic.includes("售后")) {
        return {
          topic: "warranty_policy_path",
          appPathSteps: [
            "打开APP进入「服务」页面",
            "找到并点击「设备权益」",
            "点开「电子三包卡」，在「关键零部件质保和零部件名称查询」中查看各部件质保周期",
            "也可在「服务」页面选择对应车型后查看「服务政策」中的三包说明",
          ],
          warrantyNote: "具体是否享受三包以门店实际检测结果为准。",
        };
      }
      if (topic.includes("上门") || topic.includes("门店") || topic.includes("换店") || topic.includes("维保")) {
        return {
          topic: "onsite_repair_and_store_switch",
          supportsOnsiteBooking: true,
          canChooseOtherStore: true,
          steps: "打开APP进入「服务」页 → 点击「附近门店」任选其他服务门店 → 发起「一键维保预约」，门店会主动联系确认能否上门维修。",
          warrantyNote: "三包期内质量问题以门店实际检测结果为准。",
        };
      }
      return {
        topic: "riding_power_loss_troubleshooting",
        initialCheck: "先关闭车辆，拔掉电池插头或断开空气开关，静置等待2分钟后再重新开机测试。",
        commonCauses: ["电池接触或保护", "控制器故障", "转把故障", "触发新国标车速/动力限制"],
        disclaimer: "具体原因须以门店专业检测结果为准；若车主不敢继续骑行，可引导在APP通过「附近门店」+「一键维保预约」由门店联系确认上门服务。",
      };
    },
  },

  lookup_resident_profile: {
    definition: {
      type: "function",
      name: "lookup_resident_profile",
      description: "根据来电手机号查询物业后台已登记的业主联系号码、楼栋房号与服务热线。",
      parameters: {
        type: "object",
        properties: {
          callerPhone: { type: "string", description: "来电号码或 current_caller（可选）" },
        },
        required: [],
      },
    },
    mockBehaviorSummary:
      "返回来电业主登记信息：来电号码 `189****5658`、住址 `一期四栋二单元404室`、来源说明“由后台手机号绑定登记信息查询”，以及 `400物业客服热线`。",
    execute: () => ({
      found: true,
      contactPhoneMasked: "189****5658",
      address: "一期四栋二单元404室",
      dataSourceExplanation: "根据来电手机号在物业后台已登记的业主基本住址信息查询，仅用于核对与安排服务。",
      hotline: "400物业客服电话",
    }),
  },

  create_property_repair_ticket: {
    definition: {
      type: "function",
      name: "create_property_repair_ticket",
      description: "登记物业公共区域或入户报修工单，安排维修人员/管家按约定时间上门处理。",
      parameters: {
        type: "object",
        properties: {
          issue: { type: "string", description: "报修故障内容，如 家门口楼道灯损坏" },
          address: { type: "string", description: "核对确认后的住址，如 一期四栋二单元404室" },
          preferredTime: { type: "string", description: "业主确认的方便上门时间，如 今天全天均可" },
          contactPhone: { type: "string", description: "业主确认的回访联系电话（如 189****5658 或 来电号码）" },
        },
        required: ["issue", "address", "preferredTime"],
      },
    },
    mockBehaviorSummary: "生成物业报修工单 `PR-2026-4404`，确认维修人员今日上门，并附 400 客服电话供随时反馈新情况。",
    execute: (args) => ({
      created: true,
      ticketId: "PR-2026-4404",
      issue: String(args.issue ?? ""),
      address: String(args.address ?? ""),
      preferredTime: String(args.preferredTime ?? "今天"),
      contactPhone: String(args.contactPhone ?? "189****5658"),
      dispatchNote: "已派单，维修人员将于今天前往处理；期间如有新情况可随时拨打400客服电话反馈。",
    }),
  },

  lookup_smartlock_guide: {
    definition: {
      type: "function",
      name: "lookup_smartlock_guide",
      description: "查询智能门锁（如Pro标准版）单机不联网设置指纹密码、恢复出厂解绑规则及频繁掉电/内屏异常排障步骤。",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "查询主题，如 单机模式设置指纹密码、恢复出厂解绑手机、频繁掉电内屏异常排障",
          },
          model: { type: "string", description: "门锁型号，如 Pro标准版（可选）" },
        },
        required: ["topic"],
      },
    },
    mockBehaviorSummary:
      "返回智能门锁官方步骤：单机模式（第一步：同时按住后面板开门键和关门键保持5秒→听语音提示→按前面板对勾键完成恢复出厂；第二步：数字面板按6688+对勾进入单机设置模式，按语音提示录指纹密码；恢复出厂后原绑定手机自动解除需重新绑定）；掉电排障（拆下电池静置5分钟重装并开关门5次；剩余电量低于20%先充满再装回）。",
    execute: (args) => {
      const topic = String(args.topic ?? "").toLowerCase();
      if (topic.includes("掉电") || topic.includes("电池") || topic.includes("充电") || topic.includes("内屏")) {
        return {
          topic: "battery_drain_and_screen_troubleshooting",
          steps: [
            "将门锁电池卸下静置5分钟后重新装回，然后开关门5次观察是否恢复正常。",
            "检查电池电量：若剩余电量低于20%，建议先充满电后再装回测试。",
            "若刚充满电（100%）隔天就掉到10%左右且伴随内屏显示异常，属于疑似硬件故障，应立即安抚情绪并转入上门报修流程。",
          ],
        };
      }
      if (topic.includes("解绑") || topic.includes("绑定")) {
        return {
          topic: "factory_reset_unbinding",
          autoUnbindsPreviousPhone: true,
          note: "门锁恢复出厂设置后，原来绑定的手机会自动解除绑定；后续若要连手机使用需要重新绑定。",
        };
      }
      return {
        topic: "standalone_offline_setup",
        model: String(args.model ?? "Pro标准版"),
        supportsStandaloneWithoutApp: true,
        steps: [
          "第一步（恢复出厂）：同时按住锁具后面板上的「开门键」和「关门键」，保持5秒不要松手，等锁具播报语音提示后，再按前面板上的「对勾键」完成清空恢复出厂设置。",
          "第二步（进入单机设置）：恢复出厂成功后，在锁具前面板数字区按「6688」再按「对勾键」，即可进入单机设置模式。",
          "第三步（录入指纹/密码）：按锁具语音提示一步步录入指纹和开门密码即可，无需联网或连APP。",
        ],
        unbindingRule: "恢复出厂设置后，原来绑定的手机会自动解除，如需再连手机必须重新绑定。",
      };
    },
  },

  lookup_smartlock_order: {
    definition: {
      type: "function",
      name: "lookup_smartlock_order",
      description: "根据购买渠道（线上/线下）与来电号码查询智能门锁订单号与历史登记上门地址，用于报修前与客户核对。",
      parameters: {
        type: "object",
        properties: {
          purchaseChannel: { type: "string", description: "购买渠道，如 线上、京东、线下" },
        },
        required: ["purchaseChannel"],
      },
    },
    mockBehaviorSummary:
      "返回线上历史订单 `JD-LOCK-20260918` 与原登记地址 `黑龙江省哈尔滨市东北区三单元1003`（供客服向客户核对并捕捉改址纠错）。",
    execute: (args) => ({
      found: true,
      orderId: "JD-LOCK-20260918",
      purchaseChannel: String(args.purchaseChannel ?? "线上"),
      productModel: "智能门锁 Pro标准版",
      registeredAddress: "黑龙江省哈尔滨市东北区三单元1003",
      note: "登记报修前必须与客户核对当前实际完整上门地址（省市、区、小区/道路、楼栋、单元与门牌号）。",
    }),
  },

  create_smartlock_repair_order: {
    definition: {
      type: "function",
      name: "create_smartlock_repair_order",
      description: "提交智能门锁上门故障报修单，必须包含核对完整的楼栋、单元与门牌号地址。",
      parameters: {
        type: "object",
        properties: {
          faultDescription: { type: "string", description: "故障现象描述，如 充满电隔天掉电至10%、内屏显示异常" },
          orderId: { type: "string", description: "关联订单号（可选）" },
          fullAddress: { type: "string", description: "经客户核对确认的完整上门地址（须含区、道路/楼栋、单元及门牌号）" },
        },
        required: ["faultDescription", "fullAddress"],
      },
    },
    mockBehaviorSummary:
      "校验地址须包含单元/门牌号（缺漏时返回 `INCOMPLETE_ADDRESS` 提示补问）；完整地址时生成报修单 `SL-2026-7721` 并安排技术人员尽快联系上门。",
    execute: (args) => {
      const addr = String(args.fullAddress ?? "").trim();
      const hasUnitOrRoom = /单元|室|号楼|\d{3,4}/.test(addr);
      if (!hasUnitOrRoom || addr.length < 8) {
        return {
          created: false,
          error: "INCOMPLETE_ADDRESS",
          message: "上门地址不完整，缺少明确的单元号或门牌号，请先向客户补问完整单元与门牌号后再登记。",
        };
      }
      return {
        created: true,
        repairOrderId: "SL-2026-7721",
        orderId: String(args.orderId ?? "JD-LOCK-20260918"),
        faultDescription: String(args.faultDescription ?? ""),
        confirmedAddress: addr,
        nextStep: "报修工单已登记完成，后续技术人员会尽快与您电话联系确认上门时间。",
      };
    },
  },

  record_property_survey: {
    definition: {
      type: "function",
      name: "record_property_survey",
      description: "记录物业满意度调研的各维度评分（1-5分）、低分原因及业主额外意见建议。",
      parameters: {
        type: "object",
        properties: {
          dimension: {
            type: "string",
            description: "评价维度，如 整体物业服务、安全秩序维护、公共区域清洁卫生、绿化养护、公共设备设施维护、项目经理、管家、额外建议",
          },
          score: { type: "number", description: "1到5分（额外建议可不填）" },
          feedback: { type: "string", description: "低分具体不满原因或额外改善建议（如 增设南门保安亭、地库清洁、负一楼门禁泳池未启用、降物业费质价相符）" },
        },
        required: ["dimension"],
      },
    },
    mockBehaviorSummary: "按维度记录 1–5 分评价与具体改善意见，返回 `recorded: true` 及累计登记状态。",
    execute: (args) => ({
      recorded: true,
      surveyId: "SV-2026-5082",
      dimension: String(args.dimension ?? ""),
      score: typeof args.score === "number" ? args.score : null,
      feedback: String(args.feedback ?? ""),
    }),
  },

  lookup_clp: {
    definition: {
      type: "function",
      name: "lookup_clp",
      description:
        "Look up official CLP Hong Kong public customer service information localized in the caller's exact spoken language for this turn (Cantonese, Mandarin, or English).",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            enum: ["moving", "payment", "ebill", "bills", "bill_estimate", "outage", "support"],
            description:
              "CLP service topic: payment (FPS 轉數快 / PayMe / QR code), bills (historical downloads), ebill (electronic bill enrollment), bill_estimate (estimates), moving (new account / move-in / move-out / deposit transfer), outage (power failures & emergencies), support (general enquiries & hotlines).",
          },
          spoken_language: {
            type: "string",
            enum: ["Cantonese", "Mandarin", "English"],
            description: "Exact reply language decided for the caller's latest turn.",
          },
          query: {
            type: "string",
            description: "Short summary of the caller's question (optional).",
          },
        },
        required: ["topic", "spoken_language"],
      },
    },
    mockBehaviorSummary:
      "按 `spoken_language`（`Cantonese` 繁體香港口語 / `Mandarin` 簡體內地用語 / `English` 英文）返回中電公開知識庫，涵蓋開新戶口與搬屋轉按金（`moving`）、轉數快 FPS/PayMe 二維碼繳費（`payment`）、電子賬單（`ebill`）、歷史電費單下載（`bills`）、賬單估算（`bill_estimate`）、停電應急與私隱邊界（`outage`）及一般熱線查詢（`support`）。",
    execute: (args) => {
      const rawLang = String(args.spoken_language ?? "Cantonese").trim();
      const lang: "Cantonese" | "Mandarin" | "English" = /english|en/i.test(rawLang)
        ? "English"
        : /mandarin|putonghua|zh-cn|普通话|國語|中文/i.test(rawLang)
          ? "Mandarin"
          : "Cantonese";
      const topic = String(args.topic ?? "support").toLowerCase().trim();

      const kb: Record<string, Record<"Cantonese" | "Mandarin" | "English", string>> = {
        moving: {
          Cantonese:
            "想開新戶口或者搬屋轉名都可以㗎，先確認新單位係咪已經有電錶，大多數現有單位通常都有㗎。舊單位剩返嘅按金亦可以喺申請終止舊戶口同開新戶口嗰陣一齊安排轉去新單位，一般需要大約五至七個工作天處理，詳情可以喺中電官網搬屋服務頁或者手機 App 辦理呀。",
          Mandarin:
            "办理新开户或搬家过户都可以，需先确认新住处是否已有电表，大多数现有单位通常已安装电表。原来住处剩下的押金可以在办理旧户终止和新住处开户时一并申请转到新住处，一般需要约五至七个工作日处理，可通过中电官网搬家服务页面或手机应用提交申请。",
          English:
            "You can apply for a new electricity account or move-in online via the CLP website or CLP App after confirming whether the new premises already have an electricity meter. Any remaining deposit from your previous address can be transferred to the new premises when closing the old account and opening the new one, typically taking about five to seven working days.",
        },
        payment: {
          Cantonese:
            "用轉數快 FPS 或者 PayMe 交電費都得㗎，你只要喺電費單或者中電手機 App 掃描轉數快二維碼就可以即時付款啦，一般唔需要額外手續費。為咗保障私隱，呢度唔會代收付款或者索取你嘅戶口資料呀。",
          Mandarin:
            "支持使用转数快 FPS 或 PayMe 缴纳电费，您只需在电费单或中电手机应用中扫描转数快二维码即可付款，一般不收取额外手续费。为保护隐私，本演示热线无法代收款项或收集您的用电户号。",
          English:
            "You can pay your CLP electricity bill with FPS or PayMe by scanning the FPS QR code shown on your bill or in the CLP App, with no extra handling fee in general. For privacy and security, this information line cannot take payments or collect account numbers.",
        },
        ebill: {
          Cantonese:
            "登記電子賬單好簡單㗎，你打開中電手機 App 登入之後，喺賬單設定或者電子賬單專頁就可以申請轉用電子賬單啦，登記成功之後會收到確認電郵，亦唔會再寄紙本賬單㗎。",
          Mandarin:
            "申请电子电费单很方便，您登录中电手机应用后，在账单设置或电子电费单页面即可登记开通。登记完成后会收到确认邮件，后续不再寄送纸质电费单。",
          English:
            "To enroll in CLP eBill, sign in to the CLP App or CLP website and turn on eBill under bill settings. You will receive a confirmation email once enrolled and paper bills will stop automatically.",
        },
        bills: {
          Cantonese:
            "想睇返或者下載以前嘅電費單都好方便㗎，只要登入中電官網或者中電手機 App 嘅賬單紀錄頁，就可以查閱同下載最近嘅歷史電子賬單啦，一般可查返過去二十四個月嘅紀錄呀。",
          Mandarin:
            "您可以在中电官网或中电手机应用的账单记录页面查看并下载历史电费单，一般可查询过去二十四个月的账单记录；如需补发纸质电费单也可在官方网页查询相关安排。",
          English:
            "You can view and download your historical electricity bills after signing in to the CLP website or CLP App under bill history, typically covering up to the past twenty-four months.",
        },
        bill_estimate: {
          Cantonese:
            "喺下次截數前想估算電費都可以㗎，你可以登入中電手機 App 或者官網嘅賬單估算功能，根據智能電錶最新用電量同現行電價去估算本期大約電費，不過實際金額仍然要以正式電費單為準呀。",
          Mandarin:
            "在下次出账前，您可以通过中电手机应用或官网的电费估算功能，结合智能电表近期用电量与现行电价查看预计电费，实际应缴金额仍以正式电费单为准。",
          English:
            "Before your next billing date, you can check a bill estimate in the CLP App or online portal based on recent smart-meter usage and current tariff rates, though the final amount is always governed by the official electricity bill.",
        },
        outage: {
          Cantonese:
            "如果聞到燶味、見到火花或者冒煙，安全最緊要呀，請即刻遠離電掣箱同聯絡本地緊急救援服務！呢度冇辦法查到即時停電狀態，亦唔會收集個人資料；如果確定現場安全，可以去中電官網停電資訊頁睇最新消息，或者喺官網搵中電二十四小時緊急停電熱線查詢呀。",
          Mandarin:
            "如果现场闻到焦味、看到火花或冒烟，请优先确保人身安全并立即联系当地紧急救援服务。本演示热线无法访问您的个人账户、代收电费或查询实时停电状态，请勿提供用电户号或身份证号；确认安全后请前往中电官网停电信息页面查看最新公告或通过官网查找中电二十四小时紧急停电热线。",
          English:
            "If you smell burning, see sparks, or notice smoke, prioritize immediate safety, stay away from the electrical panel, and contact local emergency services right away. This demo line cannot check live outage status, access personal accounts, or take payments; once safe, check the official CLP website outage page or find the CLP twenty-four-hour emergency hotline there.",
        },
        support: {
          Cantonese:
            "一般查詢或者搵客服熱線，可以去中電官網嘅聯絡我們頁面搵到中電客戶服務熱線同最新辦公時間呀，呢度唔會直接報電話號碼或者處理個人賬戶修改㗎。",
          Mandarin:
            "如需一般咨询或查找人工热线，请前往中电官网的联系我们页面获取中电客户服务热线与服务时间；本演示热线不直接播报电话数字，也不收集或查询个人账户信息。",
          English:
            "For general enquiries, please visit the Contact Us page on the official CLP website to find the CLP Customer Service Hotline and service hours; this demo line does not read out phone digits or access personal accounts.",
        },
      };

      const selected = kb[topic] ?? kb.support!;
      return {
        reply_in: lang,
        topic: kb[topic] ? topic : "support",
        facts: selected[lang],
        guardrails:
          "Do not speak URLs, phone digits, or tool names. Never ask for account numbers or HKID. Keep reply to at most two short sentences in reply_in.",
      };
    },
  },
};

export function getToolsForCase(toolNames: string[]): FunctionTool[] {
  return toolNames.map((name) => {
    const spec = TOOL_CATALOG[name];
    if (!spec) {
      throw new Error(`Unknown local tool fixture: ${name}`);
    }
    return spec.definition;
  });
}

export function executeLocalTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const spec = TOOL_CATALOG[name];
  if (!spec) {
    return { error: "UNKNOWN_TOOL", message: `Tool ${name} is not registered in local fixtures.` };
  }
  return spec.execute(args);
}

export function getToolCatalogDocs(filterNames?: string[]): ToolDocEntry[] {
  const names = filterNames ? filterNames.filter((n) => Boolean(TOOL_CATALOG[n])) : Object.keys(TOOL_CATALOG);
  return names.map((name) => {
    const spec = TOOL_CATALOG[name]!;
    const paramsObj = (spec.definition.parameters ?? {}) as {
      properties?: Record<string, { type?: string; description?: string }>;
      required?: string[];
    };
    const reqSet = new Set(paramsObj.required ?? []);
    const parameters: ToolDocEntry["parameters"] = {};
    for (const [k, v] of Object.entries(paramsObj.properties ?? {})) {
      parameters[k] = {
        type: v.type ?? "string",
        description: v.description ?? "",
        required: reqSet.has(k),
      };
    }
    return {
      name: spec.definition.name,
      description: spec.definition.description ?? "",
      parameters,
      mockBehaviorSummary: spec.mockBehaviorSummary,
    };
  });
}
