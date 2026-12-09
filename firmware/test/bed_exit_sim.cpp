// Bed-exit scenarios for Sleep.ino (fw 2.6.0). Run: bash firmware/test/run_bed_exit_sim.sh
// Each "minute" is 150 polls of 0.4 s. Min{presence, radar in-bed flag, distance cm, movement range, breathing seen}.
#include "types.h"
uint32_t g_ms=1; Log LOG; DevSettings g_set; volatile bool g_endSession=false;
uint32_t nowEpoch(){ return 1765000000u + g_ms/1000; }
void sleepFeed(const SensorData&, SleepLive&, NightReport&, bool&);
// one "minute" of polls with a given scenario
struct Min { int pr, bed, dist, range, vital; };
static int run(const Min* plan, int n, const char* name, int expectEndMin, int expectEndBy) {
  // fresh state: feed until no session (reuse process; reset via end)
  SleepLive lv; NightReport r; bool rep=false; int endAt=-1, endBy=0;
  for (int m=0;m<n;m++) for (int k=0;k<150;k++) {       // 150 polls * 0.4 s = 60 s
    g_ms += 400; SensorData s; s.presence=plan[m].pr; s.inBed=plan[m].bed; s.distance=plan[m].dist;
    s.movingRange=plan[m].range; s.rawVital=plan[m].vital; s.heartRate=plan[m].vital?60:0; s.breathRate=plan[m].vital?14:0;
    s.sleepState=3;
    sleepFeed(s, lv, r, rep);
    if (rep && endAt<0) { endAt=m; endBy=r.endBy; }
  }
  bool ok = endAt==expectEndMin && (expectEndMin<0 || endBy==expectEndBy);
  printf("%-55s end at min %d (by %d), want %d (by %d)  %s\n", name, endAt, endBy, expectEndMin, expectEndBy, ok?"OK":"FAIL");
  g_endSession=true; for(int k=0;k<3;k++){ g_ms+=400; SensorData s; sleepFeed(s,lv,r,rep);} // close leftovers
  g_ms += 600000;
  return ok?0:1;
}
int main(){
  LOG.quiet=true; g_set.exit_s=300; g_set.min_sess=25;
  static Min p[600]; int fails=0, n;
  const Min SLEEP{1,1,80,2,1}, STILL_FLAGOFF{1,0,80,2,1}, TURN{1,1,85,20,0},
            DESK{1,0,220,6,1}, PHANTOM{1,0,250,3,0}, WALK{1,0,200,25,0}, GONE{0,0,0,0,0}, SITEDGE{1,1,150,3,1};
  // 1. phantom presence after getting up: was never ending; now fast exit
  n=0; for(int i=0;i<300;i++) p[n++]=SLEEP; for(int i=0;i<2;i++) p[n++]=WALK; for(int i=0;i<200;i++) p[n++]=PHANTOM;
  fails+=run(p,n,"get up, radar keeps present (phantom)",302,2);
  // 2. sleeper whose radar flag drops, turning over sometimes: must NOT end
  n=0; for(int i=0;i<60;i++) p[n++]=SLEEP; for(int r=0;r<10;r++){ for(int i=0;i<40;i++) p[n++]=STILL_FLAGOFF; p[n++]=TURN; p[n++]=TURN; }
  fails+=run(p,n,"still sleeper, flag drops + turnovers (no false exit)",-1,0);
  // 3. walk out of the room: nobody present -> normal 5 min timeout
  n=0; for(int i=0;i<200;i++) p[n++]=SLEEP; for(int i=0;i<20;i++) p[n++]=GONE;
  fails+=run(p,n,"leave the room (presence drops)",205,1);
  // 4. get up and sit at a desk (breathing visible, far away, flag off): out of bed via vote, 5 min
  n=0; for(int i=0;i<200;i++) p[n++]=SLEEP; for(int i=0;i<30;i++) p[n++]=DESK;
  fails+=run(p,n,"sit at a desk 2 m away (breathing seen)",205,1);
  // 5. first minutes sitting on the bed edge, then lie down: bed distance re-learned, no false exit
  n=0; for(int i=0;i<10;i++) p[n++]=SITEDGE; for(int i=0;i<300;i++) p[n++]=SLEEP;
  fails+=run(p,n,"sat on the edge first, then lay down",-1,0);
  n=0; for(int i=0;i<10;i++) p[n++]=SITEDGE; for(int i=0;i<300;i++) p[n++]=SLEEP; for(int i=0;i<2;i++) p[n++]=WALK; for(int i=0;i<50;i++) p[n++]=PHANTOM;
  fails+=run(p,n,"edge first, sleep, then phantom after getting up",312,2);
  printf(fails? "%d FAILED\n":"all passed\n", fails);
  return fails;
}
