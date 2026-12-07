// Headless test client for the Expedition server: joins, logs chat/titles/forms and
// answers every form with button 0 (so NPC "continue" buttons can be exercised).
package main

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"strings"
	"time"

	"github.com/df-mc/go-nethernet/endpoint"
	"github.com/sandertv/gophertunnel/minecraft"
	"github.com/sandertv/gophertunnel/minecraft/protocol"
	"github.com/sandertv/gophertunnel/minecraft/protocol/login"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"
)

func main() {
	addr, name := os.Args[1], os.Args[2]
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	conn, err := minecraft.Dialer{IdentityData: login.IdentityData{DisplayName: name}}.
		DialContextNetwork(ctx, minecraft.NetherNet{Signaling: endpoint.NewClient()}, addr)
	if err != nil {
		log.Fatal("dial: ", err)
	}
	defer conn.Close()
	if err := conn.DoSpawn(); err != nil {
		log.Fatal("spawn: ", err)
	}
	log.Println("SPAWNED")
	answer := strings.ToLower(os.Getenv("ANSWER")) != "no"
	for {
		pk, err := conn.ReadPacket()
		if err != nil {
			log.Println("READ END:", err)
			return
		}
		switch p := pk.(type) {
		case *packet.Text:
			if p.TextType != packet.TextTypeTip && p.TextType != packet.TextTypePopup {
				log.Println("CHAT:", p.Message)
			}
		case *packet.SetTitle:
			if p.Text != "" && p.Text != " " {
				log.Printf("TITLE(%d): %s", p.ActionType, p.Text)
			}
		case *packet.ModalFormRequest:
			var f map[string]any
			_ = json.Unmarshal(p.FormData, &f)
			body, _ := f["content"].(string)
			if len(body) > 160 {
				body = body[:160] + "..."
			}
			log.Printf("FORM %v | %v | buttons=%v", f["title"], strings.ReplaceAll(body, "\n", " "), f["buttons"])
			if answer {
				go func(id uint32, typ any) {
					time.Sleep(700 * time.Millisecond)
					data := []byte("0")
					if typ == "modal" {
						data = []byte("true")
					}
					_ = conn.WritePacket(&packet.ModalFormResponse{FormID: id, ResponseData: protocol.Option(data)})
				}(p.FormID, f["type"])
			}
		case *packet.Disconnect:
			log.Println("DISCONNECT:", p.Message)
			return
		}
	}
}
