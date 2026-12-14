# Enemy Commander Companion

This Windows app includes both sides of the Mud and Blood Enemy Commander mod. The host uses it to create a peer-to-peer invite; the friend installs the same app, pastes that invite, and returns an answer. The two apps exchange game commands directly over a WebRTC data channel. There is no public web page or hosted game room. The friend does not need Mud and Blood.

## Host

1. Run `Enemy-Commander-Companion-0.2.0.exe` and start a fresh Classic run with the Enemy Commander profile.
2. In the app, choose **Host a game** and click **Create direct invite**.
3. Copy the offer and send it to your friend in the chat you already use.
4. Paste your friend's answer into **Friend's answer** and click **Connect to friend**.
5. Approve the friend, then start remote control.

## Friend

1. Run the same app; no game copy is needed.
2. Paste the host's invite under **Join a friend** and choose **Prepare direct connection**.
3. Copy the generated answer and send it back to the host.

The invite and answer are one-time connection details, not web links. Keep the app open on both computers. The connection uses WebRTC and a public STUN service only to discover a direct network path; gameplay traffic travels directly between the apps. Some strict or symmetric NATs block direct peer connections; in that case the app reports that the networks could not connect. This build does not fall back to a web relay.

## Build

Run `npm install`, then `npm run package:windows`. The portable app is written to `release`. `npm run desktop` launches the app from source.
