"""D-Link HNAP integration."""

import voluptuous as vol
from homeassistant.helpers import config_validation as cv, discovery

DOMAIN = "dlink_hnap"
CONFIG_SCHEMA = vol.Schema(
    {vol.Optional(DOMAIN): vol.Schema({
        vol.Required("host"): cv.string,
        vol.Required("password"): cv.string,
        vol.Required("type"): vol.In(["water", "motion"]),
        vol.Optional("name", default="D-Link Water Sensor"): cv.string,
        vol.Optional("username", default="Admin"): cv.string,
        vol.Optional("timeout", default=35): cv.positive_int,
    })}, extra=vol.ALLOW_EXTRA,
)

async def async_setup(hass, config):
    """Load the binary sensor from the integration's YAML configuration."""
    if DOMAIN in config:
        hass.async_create_task(discovery.async_load_platform(hass, "binary_sensor", DOMAIN, dict(config[DOMAIN]), config))
    return True
