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
