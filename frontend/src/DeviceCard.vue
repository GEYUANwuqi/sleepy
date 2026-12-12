<script setup lang="ts">
import { computed } from 'vue'
import {
  kindNames,
  systemNames,
  onlineNames,
  powerText,
  type Device,
  type DeviceHints,
} from './api'
import DeviceReadings from './DeviceReadings.vue'
import DeviceIcon from './DeviceIcon.vue'

const props = defineProps<{ device: Device; display: DeviceHints }>()
const power = computed(() => powerText(props.device))
const appName = computed(() => {
  const { device } = props
  if (device.online !== 'online' || device.state.using === false) return ''
  // A device may have defined its own app_name before the preset existed.
  if (device.custom_fields.some((field) => field.key === 'app_name')) return ''
  return device.state.app_name?.trim() ?? ''
})
const activity = computed(() => {
  const { device, display } = props
  if (device.online === 'offline') return display.offline
  const { status, using } = device.state
  if (device.online === 'online' && using === false && display.not_using) return display.not_using
  if (status) {
    const chars = Array.from(status)
    const limit = display.device_slice
    return limit && chars.length > limit ? chars.slice(0, limit).join('') + '…' : status
  }
  return !appName.value && device.online === 'online' && using === true ? display.in_use : ''
})
</script>
<template>
  <article class="device-card">
    <div class="device-icon" aria-hidden="true"><DeviceIcon :kind="device.kind" /></div>
    <div class="device-details">
      <h3>{{ device.name }}</h3>
      <p class="small muted">{{ systemNames[device.os] }} · {{ kindNames[device.kind] }}</p>
      <p v-if="appName" class="device-activity">{{ appName }}</p>
      <p v-if="activity" :class="appName ? 'small muted' : 'device-activity'">{{ activity }}</p>
    </div>
    <div class="device-readings">
      <span class="badge" :class="{ green: device.online === 'online' }"
        ><i class="dot" />{{ onlineNames[device.online] }}</span
      >
      <p v-if="power" class="small muted">{{ power }}</p>
    </div>
    <DeviceReadings :device="device" hide-app />
  </article>
</template>
