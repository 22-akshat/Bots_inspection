// Baseline 1.0 versions. The Settings page can override these (saved in the database).
export const DEFAULT_BASELINES = {
  "htm": {
    "nav_process": {
      "v": "356_00_201_01.2606010919",
      "note": "Core Navigation (Key Check)"
    },
    "nav_client": {
      "v": "356_00_201_00.2606010919",
      "note": "Core Navigation (Key Check)"
    },
    "FlashHoldMC_9": {
      "v": "356_00_89_00.20260518110659",
      "note": ""
    },
    "fusion_server": {
      "v": "356_01_66_01.202602041812",
      "note": "Sensor Fusion (Key Check)"
    },
    "audio_package": {
      "v": "356_00.00.00_2512160858",
      "note": "Key Check"
    },
    "camera_server_ipu": {
      "v": "356_01_00_01.2026010803",
      "note": "Key Check"
    },
    "error_mapper": {
      "v": "355_00_00_00_202505282042",
      "note": "Key Check"
    },
    "params_server": {
      "v": "355_00_00_00_202510280950",
      "note": "Key Check"
    },
    "agent_assistant": {
      "v": "1.3.4.2025101401",
      "note": "Standard"
    },
    "audio_proxy": {
      "v": "355_00_00_00_202506181354",
      "note": "Standard"
    },
    "clean_log": {
      "v": "release-3-5-5-3_202504251821",
      "note": "Standard"
    },
    "h100_driver": {
      "v": "356_01_00_01.2025081505",
      "note": "Standard"
    },
    "laser_scan_image_saver": {
      "v": "355_00_00_01.2025082101",
      "note": "Standard"
    },
    "log_extractor": {
      "v": "355_00_00_00_26052519",
      "note": "Standard"
    },
    "mcu_logger": {
      "v": "release_3_5_5_3_2025021301",
      "note": "Standard"
    },
    "metrics_monitor": {
      "v": "355_00_00_00_202506181402",
      "note": "Standard"
    },
    "msg_broker": {
      "v": "355_00_00_00_202506171716",
      "note": "Standard"
    },
    "nav_img_master": {
      "v": "202511141557",
      "note": "Standard"
    },
    "ntpdate": {
      "v": "355_00_00_00_202507111613",
      "note": "Standard"
    },
    "obstacle_detection_all_sensors": {
      "v": "dedocker_rk3588_2024111801",
      "note": "Standard"
    },
    "obstacle_detection_driver": {
      "v": "dedocker_rk3588_2024120303",
      "note": "Standard"
    },
    "openresty": {
      "v": "355_00_00_00_202509011622",
      "note": "Standard"
    },
    "robot-ops-agent": {
      "v": "1.3.4.2025102802",
      "note": "Standard"
    },
    "route_check": {
      "v": "355_00_00_00.2025070802",
      "note": "Standard"
    },
    "vector": {
      "v": "355_00_00_00_202506181402",
      "note": "Standard"
    },
    "victoria-metrics": {
      "v": "355_00_00_00_202506181402",
      "note": "Standard"
    }
  },
  "vtm": {
    "agent_assistant": {
      "v": "1.3.7.2026031701",
      "note": ""
    },
    "audio_package": {
      "v": "356_00.00.00_2512160858",
      "note": ""
    },
    "audio_proxy": {
      "v": "355_00_00_00_202506181354",
      "note": ""
    },
    "c206_driver": {
      "v": "dedocker_rk3588_2025052701",
      "note": ""
    },
    "camera_server_ipu": {
      "v": "356_01_00_01.2025092601",
      "note": ""
    },
    "error_mapper": {
      "v": "355_00_00_00_202505282042",
      "note": ""
    },
    "FlashHoldMC_9": {
      "v": "356_00_89_00.20260518110659",
      "note": ""
    },
    "fusion_server": {
      "v": "356_01_13_01.202606011852",
      "note": ""
    },
    "laser_scan_image_saver": {
      "v": "355_00_00_01.2025082101",
      "note": ""
    },
    "log_extractor": {
      "v": "355_00_00_00_26052519",
      "note": ""
    },
    "mcu_logger": {
      "v": "356_00_00_01_202508271233",
      "note": ""
    },
    "metrics_monitor": {
      "v": "355_00_00_00_202506181402",
      "note": ""
    },
    "msg_broker": {
      "v": "355_00_00_00_202506171716",
      "note": ""
    },
    "nav_client": {
      "v": "356_00_179_00.2605190919",
      "note": ""
    },
    "nav_img_master": {
      "v": "202511141557",
      "note": ""
    },
    "nav_process": {
      "v": "356_00_179_01.2605190919",
      "note": ""
    },
    "ntpdate": {
      "v": "355_00_00_00_202507111613",
      "note": ""
    },
    "openresty": {
      "v": "355_00_00_00_202509011622",
      "note": ""
    },
    "params_server": {
      "v": "355_00_00_00_202510280950",
      "note": ""
    },
    "pavo2s_driver": {
      "v": "dedocker_rk3588_202502901",
      "note": ""
    },
    "qrlocation_net": {
      "v": "356_02_01_01.2026052702",
      "note": ""
    },
    "robot-ops-agent": {
      "v": "1.3.7.2026042402",
      "note": ""
    },
    "route_check": {
      "v": "355_00_00_00.2025070802",
      "note": ""
    },
    "vector": {
      "v": "355_00_00_00_202506181402",
      "note": ""
    },
    "victoria-metrics": {
      "v": "355_00_00_00_202506181402",
      "note": ""
    }
  }
};

// Baseline 1.1 VTM firmware versions (26 components).
export const VTM_FW_BASELINE_1_1 = {
  "agent_assistant": "1.3.7.2026031701",
  "audio_package": "356c56_00_21_00.2612070618",
  "audio_proxy": "355_00_00_00_202506181354",
  "c206_driver": "dedocker_rk3588_2025052701",
  "camera_server_ipu": "356_01_61_01.202611121917",
  "error_mapper": "355_00_00_00_202611042046",
  "FlashHoldMC_9": "356_00_125_00.20261125143531",
  "fusion_server": "356_01_30_01.202610281354",
  "laser_scan_image_saver": "355_00_00_01.2025082101",
  "log_extractor": "355_00_00_00_26111020",
  "mcu_logger": "355_00_00_00_202603160902",
  "metrics_monitor": "355_00_00_00_202506181402",
  "msg_broker": "355_00_00_00_202506171716",
  "nav_app_master": "356c56_00_21_01.2612070618",
  "nav_client": "356c56_00_21_00.2612070618",
  "nav_img_master": "202511141557",
  "nav_process": "356c56_00_21_01.2612070618",
  "ntpdate": "355_00_00_00_202507111613",
  "openresty": "355_00_00_00_202509011622",
  "params_server": "355_00_00_00_202610281409",
  "pavo2s_driver": "dedocker_rk3588_202502901",
  "qrlocation_net": "356_02_57_01.2026113002",
  "robot-ops-agent": "1.3.7.2026042402",
  "route_check": "355_00_00_00.2025070802",
  "vector": "355_00_00_00_202506181402",
  "victoria-metrics": "355_00_00_00_202506181402"
};
