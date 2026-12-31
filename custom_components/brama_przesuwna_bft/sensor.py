"""Sensor interface for external displays such as Jarvis."""

from __future__ import annotations

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import Event, HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_state_change_event

from .discovery import discover_esphome_gate_nodes

from .const import (
    DOMAIN,
    OPTION_ENTRANCE_LIGHTING,
    OPTION_LAMP_MODE,
    OPTION_OPENING_DIRECTION,
    OPTION_PEDESTRIAN_MODE,
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the dedicated external-display data entity."""
    entity = JarvisGateSensor(entry)
    async_add_entities([entity])

    entities = entity._entities(hass)
    watched = [
        entity_id
        for role in (
            "status",
            "position",
            "photocell",
            "manual_lock",
            "pillar_button_lock",
            "entrance_lighting",
            "gate_button_event",
            "wicket_button_event",
            "pillar_button_event",
        )
        if (entity_id := entities.get(role))
    ]

    if watched:
        async def _refresh_gate_data(event: Event) -> None:
            """Refresh attributes when the configured gate data changes."""
            entity.async_write_ha_state()

        entry.async_on_unload(
            async_track_state_change_event(hass, watched, _refresh_gate_data)
        )


class JarvisGateSensor(SensorEntity):
    """Publish configured gate data for external displays, separately from the wicket switch."""

    _attr_has_entity_name = False
    _attr_name = "Brama przesuwna BFT Jarvis"
    _attr_icon = "mdi:gate"
    _attr_entity_registry_enabled_default = True

    def __init__(self, entry: ConfigEntry) -> None:
        self._entry = entry
        self._attr_unique_id = f"{DOMAIN}_jarvis"

    @property
    def native_value(self) -> str:
        """Return a stable state; live gate data is exposed in attributes."""
        return "ready"

    def _option(self, key: str, default):
        """Read current option, falling back to initial setup data."""
        return self._entry.options.get(key, self._entry.data.get(key, default))

    def _entities(self, hass: HomeAssistant | None = None) -> dict:
        """Return configured entities, migrating P4 from switch to light when detected."""
        entities = dict(self._entry.options.get(
            "esphome_entities", self._entry.data.get("esphome_entities", {})
        ))
        configured_lighting = entities.get("entrance_lighting", "")
        if configured_lighting.startswith("switch."):
            device_id = self._entry.options.get(
                "esphome_device_id", self._entry.data.get("esphome_device_id")
            )
            for node in discover_esphome_gate_nodes(hass or self.hass):
                if node.get("device_id") != device_id:
                    continue
                discovered_lighting = node.get("entities", {}).get("entrance_lighting", "")
                if discovered_lighting.startswith("light."):
                    entities["entrance_lighting"] = discovered_lighting
                break
        return entities

    @property
    def extra_state_attributes(self) -> dict:
        """Expose gate state, position, settings and configured control entity IDs."""
        entities = self._entities()
        status_entity = entities.get("status")
        position_entity = entities.get("position")
        status = (
            self.hass.states.get(status_entity)
            if self.hass and status_entity
            else None
        )
        position = (
            self.hass.states.get(position_entity)
            if self.hass and position_entity
            else None
        )

        try:
            gate_position = (
                float(position.state)
                if position and position.state not in ("unknown", "unavailable")
                else None
            )
        except (TypeError, ValueError):
            gate_position = None

        def _state(role: str) -> str:
            entity_id = entities.get(role)
            state = self.hass.states.get(entity_id) if self.hass and entity_id else None
            return state.state if state else "unknown"

        return {
            "opening_direction": self._option(OPTION_OPENING_DIRECTION, "left"),
            "lamp_mode": self._option(OPTION_LAMP_MODE, "auto"),
            "entrance_lighting_enabled": bool(
                self._option(OPTION_ENTRANCE_LIGHTING, False)
            ),
            # String companion for simple ESPHome text-sensor consumers.
            "entrance_lighting_enabled_text": (
                "true" if self._option(OPTION_ENTRANCE_LIGHTING, False) else "false"
            ),
            "pedestrian_mode_enabled": bool(
                self._option(OPTION_PEDESTRIAN_MODE, False)
            ),
            "esphome_device": self._entry.options.get(
                "esphome_device_name", self._entry.data.get("esphome_device_name")
            ),
            "esphome_node_id": self._entry.options.get(
                "esphome_node_id", self._entry.data.get("esphome_node_id")
            ),
            "status_entity": status_entity or "",
            "position_entity": position_entity or "",
            "main_button_entity": entities.get("main_button") or "",
            "pedestrian_button_entity": entities.get("pedestrian_button") or "",
            "photocell_entity": entities.get("photocell") or "",
            "manual_lock_entity": entities.get("manual_lock") or "",
            "manual_lock_state": _state("manual_lock"),
            "pillar_button_lock_entity": entities.get("pillar_button_lock") or "",
            "pillar_button_lock_state": _state("pillar_button_lock"),
            "entrance_lighting_entity": entities.get("entrance_lighting") or "",
            "entrance_lighting_state": _state("entrance_lighting"),
            "gate_button_event_entity": entities.get("gate_button_event") or "",
            "gate_button_event_state": _state("gate_button_event"),
            "wicket_button_event_entity": entities.get("wicket_button_event") or "",
            "wicket_button_event_state": _state("wicket_button_event"),
            "pillar_button_event_entity": entities.get("pillar_button_event") or "",
            "pillar_button_event_state": _state("pillar_button_event"),
            "gate_status": status.state if status else "unknown",
            # Firmware's "Otwarta furtka" is a partial opening of the same
            # sliding gate, not a separate physical wicket.
            "gate_is_partially_open": bool(status and status.state == "Otwarta furtka"),
            # Legacy aliases retained for existing dashboards/automations.
            "gate_is_pedestrian": bool(status and status.state == "Otwarta furtka"),
            "gate_mode": (
                "pedestrian" if status and status.state == "Otwarta furtka"
                else "gate"
            ),
            "gate_position": gate_position,
        }
