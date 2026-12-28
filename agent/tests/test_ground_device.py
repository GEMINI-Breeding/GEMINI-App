from gemi_agent.ground import device_of

UP = "Raw/2024/GEMINI/Davis/Legumes/2024-06-12/Drone/RGB"


def test_phone_rig_by_folder_and_after_upload():
    assert device_of(["x/Rover/Phone/rgb_jpg/1.jpg", "x/Rover/Phone/meta_json/1.json"])["device"] == "phone-rig"
    up = device_of([f"{UP}/Images/240612_IMG_00000.jpg", f"{UP}/Metadata/240612_IMG_00000.json"])
    assert up["device"] == "phone-rig" and up["plot_images_from"] == "frames"


def test_amiga_needs_extraction_and_rig_wins_beside_a_log():
    assert device_of(["a/Amiga/RGB/x.bin"])["needs_extraction"] is True
    assert device_of(["a/rgb_jpg/1.jpg", "a/Onboard/x.bin"])["device"] == "phone-rig"


def test_cameras():
    assert device_of(["a/IMG_1.jpg"], exif_gps=False)["plot_images_from"] == "photos"
    assert device_of(["a/IMG_1.jpg", "a/t.gpx"], exif_gps=False)["device"] == "camera-gps"
    assert device_of(["a/notes.txt"]) is None


def test_amiga_after_extraction():
    r = "Raw/2026/G/D/C/2026-07-01/Amiga/RGB"
    d = device_of([f"{r}/Images/top/rgb-1.jpg", f"{r}/Metadata/msgs_synced.csv"])
    assert d["device"] == "amiga" and d["needs_extraction"] is True


def test_a_drone_flight_log_is_not_an_amiga_log():
    from gemi_agent.ground import device_of
    base = "Raw/2025/E/Davis/Cowpea/2025-07-11/Rover/RGB/"
    assert device_of([base + "logs/00000012.BIN", base + "img_001.jpg"], exif_gps=True)["device"] == "camera-gps"
    assert device_of([base + "2025_07_11_amiga_log.bin"])["device"] == "amiga"


def test_photos_without_gps_go_to_the_photo_path():
    from gemi_agent.ground import device_of
    base = "Raw/2025/E/Davis/Cowpea/2025-07-11/Handheld/RGB/"
    assert device_of([base + "IMG_1.JPG", base + "IMG_2.JPG"], exif_gps=False)["device"] == "camera"
    assert device_of([base + "IMG_1.JPG", base + "gps_track.csv"], exif_gps=False)["device"] == "camera-gps"
