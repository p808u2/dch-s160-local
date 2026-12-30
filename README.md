# D-Link DCH-S160 local setup

Community tools for provisioning and reading a legacy D-Link DCH-S160 water sensor without the mydlink cloud. Includes a Node.js command line tool and a Home Assistant custom component. This is unofficial software; D-Link no longer supports this product.

## What worked

On an A2 sensor running firmware 1.22, WPS and a separate 2.4 GHz WPA2/AES network did not initially produce a stable connection. The sensor's own setup access point exposed a local HNAP endpoint. Sending the Wi-Fi settings through that endpoint with the password encoded as the device's JavaScript expects eventually produced a solid green LED. The sensor also reconnected after the IoT network was returned to combined 2.4/5 GHz operation. This is one observed setup, not a guarantee for every router or firmware.

An HNAP `OK` response means the settings were accepted, not that association succeeded. Check for a solid green LED and a DHCP lease. Blinking amber means the sensor is not connected. The setup access point may remain visible during troubleshooting.

## Local CLI

Requires Node.js 20 or newer. No npm dependencies are needed. Join the sensor's setup Wi-Fi network, then identify its local address from the network details or gateway. The examples below use **192.168.1.50** as a placeholder; replace it with the sensor's address, not the router's. The example PIN, SSID and BSSID are fictional.

```sh
node src/cli.mjs probe --host 192.168.1.50
node src/cli.mjs info --host 192.168.1.50 --pin 123456
node src/cli.mjs survey --host 192.168.1.50 --pin 123456
```

Use the six-digit PIN on your own label. The survey lists nearby 2.4 GHz access points. Select the BSSID for your own WPA2/AES access point, or omit `--bssid` to select the strongest matching SSID. Verify the dry run before applying:

```sh
node src/cli.mjs provision --host 192.168.1.50 --pin 123456 --ssid ExampleIoT --bssid 02:11:22:33:44:55
node src/cli.mjs provision --host 192.168.1.50 --pin 123456 --ssid ExampleIoT --bssid 02:11:22:33:44:55 --apply
```

The password is prompted without terminal echo. After provisioning, reconnect your computer to your normal LAN and find the sensor's new address in your router's DHCP leases. Reserve that address if desired.

```sh
node src/cli.mjs state --host 192.168.1.50 --pin 123456
node src/cli.mjs monitor --host 192.168.1.50 --pin 123456 --interval 5
```

`state` prints WET or DRY; its exit status is 2 for WET, 0 for DRY, and 1 for an error. Use the new LAN address in these commands. Test the probe with a damp towel, confirm the state changes, then dry it. Brief wet events can be missed between polls.

## Home Assistant

Copy `home-assistant/custom_components/dlink_hnap` into your Home Assistant configuration's `custom_components` directory. This is an unofficial adaptation of [postlund/dlink_hnap](https://github.com/postlund/dlink_hnap); retain its license. Add to `configuration.yaml`:

```yaml
dlink_hnap:
  host: 192.168.1.50
  password: !secret dch_s160_pin
  type: water
  name: Water Sensor
```

Put `dch_s160_pin: "123456"` in your local `secrets.yaml` using your actual PIN. Restart Home Assistant after installing the component. Check the moisture entity in Developer Tools → States and use its actual entity ID in an automation. See [the notification example](home-assistant/notification-example.yaml). A mobile notification requires a configured Home Assistant notification service. Test with a wet probe and verify delivery; a manual notification test alone does not verify the sensor trigger.

The water component polls every five seconds. This is a legacy custom integration; Home Assistant changes may require updates. An unavailable sensor or failed poll should be investigated; do not treat a stale dry state as proof of safety.

## Troubleshooting

- Use `/HNAP1/` with the trailing slash. A GET may return device settings; authenticated operations use SOAP POST. A 404 on another path or 501 during startup does not by itself prove the device is broken.
- Confirm your access point allows 2.4 GHz WPA2-PSK with AES. WPA3-only or mandatory protected management frames may be incompatible. Try a separate WPA2 network if necessary; restore other settings after confirming reconnection.
- An accepted configuration does not prove the password or BSSID is correct. Check the LED and DHCP leases, and verify client isolation is not blocking access from Home Assistant.
- Firmware 1.22's JavaScript passes an unexpanded key to its AES routine. The CLI reproduces that behavior for Wi-Fi password encoding; ordinary AES-256 ECB is not equivalent. Other firmware may differ.
- `--raw` can expose nearby network identifiers or device details. Redact output before sharing.

## Security and limitations

HNAP uses unencrypted HTTP on the LAN. Keep the device on a trusted, restricted network and never forward its management port to the internet. The label PIN is a weak credential; protect it and the Wi-Fi password. CLI PIN arguments may appear in shell history and process listings. Do not commit secrets, captures, local addresses, or actual network identifiers. This legacy device no longer receives security updates.

The audible alarm and local monitoring are useful but do not replace regular physical checks. This project does not control a shutoff valve. Automations depend on power, network connectivity, and Home Assistant.

## Credits

The HNAP component derives from [Pierre Ståhl's dlink_hnap](https://github.com/postlund/dlink_hnap), MIT licensed; see [upstream license](home-assistant/LICENSE.upstream). The provisioning investigation builds on [UpDryTwist's DCH-S150 script](https://github.com/UpDryTwist/defogger-dch-s150/blob/master/dch-wifi.py) and the [ELVIS mydlink research](https://wiki.elvis.science/index.php?title=Examination_of_mydlink%E2%84%A2_home_devices). Thanks also to the Home Assistant community discussions on the [DCH-S150](https://community.home-assistant.io/t/d-link-motion-sensor-dch-s150/9850/176) and [DCH-S160](https://community.home-assistant.io/t/d-link-water-sensor-dch-s160/40397).
